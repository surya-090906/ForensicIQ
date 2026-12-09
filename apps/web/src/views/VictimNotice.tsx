import { useLocale } from '../i18n/context';

export function VictimNotice() {
  const { t } = useLocale();
  const [opening, remainder] = t('officialNotice').split('{phone}');
  const [middle, ending] = remainder.split('{site}');
  return <aside className="panel complaint-notice" aria-label={t('officialGuidance')}>
    <p>{opening}<a href="tel:1930">1930</a>{middle}<a href="https://cybercrime.gov.in/">cybercrime.gov.in</a>{ending}</p>
  </aside>;
}
