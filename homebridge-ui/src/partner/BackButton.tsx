import { ArrowLeftIcon } from '@radix-ui/react-icons';

export function BackButton({ label, onBack }: { label: string; onBack: () => void }) {
  return (
    <button type="button" className="icon-back" aria-label={label} title={label} onClick={onBack}>
      <ArrowLeftIcon aria-hidden="true" />
    </button>
  );
}
