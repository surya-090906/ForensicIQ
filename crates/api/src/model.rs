use std::{env, future::Future, io, pin::Pin, time::Duration};

use reqwest::{Client, Url};
use serde::Deserialize;
use serde_json::json;

const MAX_RESPONSE_BYTES: usize = 64 * 1024;

pub type ModelFuture<'a> = Pin<Box<dyn Future<Output = Result<String, ModelError>> + Send + 'a>>;

pub trait ModelProvider: Send + Sync {
    fn complete(&self, system: &str, user: &str) -> ModelFuture<'_>;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ModelError {
    Timeout,
    Provider,
}

pub struct OpenAiCompatible {
    client: Client,
    base_url: Url,
    api_key: Option<String>,
    model: String,
}

impl OpenAiCompatible {
    pub fn from_env() -> io::Result<Option<(&'static str, Self)>> {
        Self::from_config(|name| env::var(name).ok())
    }

    fn from_config(
        get: impl Fn(&str) -> Option<String>,
    ) -> io::Result<Option<(&'static str, Self)>> {
        let invalid = |message| io::Error::new(io::ErrorKind::InvalidInput, message);
        let (name, base_url, api_key, model) = match get("FORENSICIQ_MODEL_PROVIDER").as_deref() {
            None | Some("none") => return Ok(None),
            Some("local") => {
                let url = get("FORENSICIQ_LOCAL_MODEL_URL")
                    .and_then(|value| Url::parse(&value).ok())
                    .filter(|url| {
                        matches!(url.scheme(), "http" | "https")
                            && matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))
                            && url.username().is_empty()
                            && url.password().is_none()
                            && url.query().is_none()
                            && url.fragment().is_none()
                    })
                    .ok_or_else(|| {
                        invalid("FORENSICIQ_LOCAL_MODEL_URL must be a loopback HTTP(S) base URL")
                    })?;
                ("local", url, None, "local".to_owned())
            }
            Some("groq") => {
                if get("FORENSICIQ_HOSTED_MODEL_OPT_IN").as_deref() != Some("synthetic-only") {
                    return Err(invalid(
                        "groq requires FORENSICIQ_HOSTED_MODEL_OPT_IN=synthetic-only",
                    ));
                }
                let key = get("GROQ_API_KEY")
                    .filter(|key| !key.trim().is_empty())
                    .ok_or_else(|| invalid("groq requires GROQ_API_KEY"))?;
                let url = Url::parse("https://api.groq.com/openai/v1")
                    .map_err(|_| invalid("invalid Groq base URL"))?;
                let model = get("GROQ_MODEL")
                    .filter(|value| !value.trim().is_empty())
                    .unwrap_or_else(|| "openai/gpt-oss-20b".to_owned());
                ("groq", url, Some(key), model)
            }
            Some(_) => {
                return Err(invalid(
                    "FORENSICIQ_MODEL_PROVIDER must be none, local or groq",
                ));
            }
        };
        let client = Client::builder()
            .timeout(Duration::from_secs(20))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .build()
            .map_err(|_| io::Error::other("could not initialize model HTTP client"))?;
        Ok(Some((
            name,
            Self {
                client,
                base_url,
                api_key,
                model,
            },
        )))
    }

    pub fn model(&self) -> &str {
        &self.model
    }
}

impl ModelProvider for OpenAiCompatible {
    fn complete(&self, system: &str, user: &str) -> ModelFuture<'_> {
        let url = format!(
            "{}/chat/completions",
            self.base_url.as_str().trim_end_matches('/')
        );
        let mut request = self.client.post(url).json(&json!({
            "model": self.model,
            "temperature": 0,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user}
            ]
        }));
        if let Some(key) = &self.api_key {
            request = request.bearer_auth(key);
        }
        Box::pin(async move {
            let mut response = request.send().await.map_err(request_error)?;
            if !response.status().is_success() {
                return Err(ModelError::Provider);
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(request_error)? {
                if chunk.len() > MAX_RESPONSE_BYTES - body.len() {
                    return Err(ModelError::Provider);
                }
                body.extend_from_slice(&chunk);
            }
            let completion: Completion =
                serde_json::from_slice(&body).map_err(|_| ModelError::Provider)?;
            completion
                .choices
                .into_iter()
                .next()
                .map(|choice| choice.message.content)
                .ok_or(ModelError::Provider)
        })
    }
}

fn request_error(error: reqwest::Error) -> ModelError {
    if error.is_timeout() {
        ModelError::Timeout
    } else {
        ModelError::Provider
    }
}

#[derive(Deserialize)]
struct Completion {
    choices: Vec<Choice>,
}

#[derive(Deserialize)]
struct Choice {
    message: Message,
}

#[derive(Deserialize)]
struct Message {
    content: String,
}

#[cfg(test)]
mod tests {
    use super::OpenAiCompatible;

    #[test]
    fn defaults_to_no_provider() {
        assert!(OpenAiCompatible::from_config(|_| None).unwrap().is_none());
    }

    #[test]
    fn local_requires_loopback() {
        let config = |url: &str| {
            OpenAiCompatible::from_config(|name| match name {
                "FORENSICIQ_MODEL_PROVIDER" => Some("local".into()),
                "FORENSICIQ_LOCAL_MODEL_URL" => Some(url.into()),
                _ => None,
            })
        };
        for url in [
            "http://localhost:8080/v1",
            "http://127.0.0.1/v1",
            "http://[::1]/v1",
        ] {
            assert!(config(url).unwrap().is_some());
        }
        assert!(config("http://localhost.evil.com/v1").is_err());
    }

    #[test]
    fn groq_requires_opt_in_and_defaults_model() {
        let config = |opt_in: Option<&str>| {
            OpenAiCompatible::from_config(|name| match name {
                "FORENSICIQ_MODEL_PROVIDER" => Some("groq".into()),
                "FORENSICIQ_HOSTED_MODEL_OPT_IN" => opt_in.map(str::to_owned),
                "GROQ_API_KEY" => Some("synthetic-placeholder".into()),
                _ => None,
            })
        };
        assert!(config(None).is_err());
        assert!(config(Some("yes")).is_err());
        assert_eq!(
            config(Some("synthetic-only")).unwrap().unwrap().1.model(),
            "openai/gpt-oss-20b"
        );
    }
}
