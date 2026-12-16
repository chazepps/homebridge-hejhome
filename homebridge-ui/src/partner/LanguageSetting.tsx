import { isLocale, languages, type Locale } from './localization';
import { useT } from './model';

export function LanguageSetting({ language, onChange }: {
  language: Locale;
  onChange: (language: Locale) => void;
}) {
  const t = useT();
  return (
    <label className="language-setting surface-panel">
      <span>{t('표시 언어', 'Display language')}</span>
      <select value={language} onChange={(event) => {
        const value = event.currentTarget.value;
        if (isLocale(value)) {
          onChange(value);
        }
      }}>
        {languages.map(({ id, flag, label }) => (
          <option key={id} value={id} lang={id}>{flag} {label}</option>
        ))}
      </select>
    </label>
  );
}
