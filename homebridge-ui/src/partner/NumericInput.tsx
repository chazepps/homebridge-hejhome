import type { ComponentPropsWithoutRef } from 'react';

interface NumericFormat {
  decimal?: boolean;
  signed?: boolean;
}

function digits({ decimal, signed }: NumericFormat) {
  return (signed ? '-?' : '') + (decimal ? '(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)' : '[0-9]+');
}

export function parseNumericValue(value: string, format: NumericFormat = {}): number | undefined {
  if (!new RegExp('^' + digits(format) + '$').test(value)) {
    return undefined;
  }
  const number = Number(value);
  return (format.decimal ? Number.isFinite(number) : Number.isSafeInteger(number)) ? number : undefined;
}

type Props = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'value' | 'inputMode' | 'pattern' | 'onChange'> & NumericFormat & {
  value: string;
  onValueChange: (value: string) => void;
};

export function NumericInput({ decimal = false, signed = false, value, onValueChange, ...props }: Props) {
  const format = { decimal, signed };
  return (
    <input
      {...props}
      type="text"
      inputMode={decimal ? 'decimal' : signed ? 'text' : 'numeric'}
      pattern={digits(format)}
      value={value}
      onChange={(event) => {
        const next = event.currentTarget.value;
        if (next === '' || (signed && next === '-') || (decimal && (next === '.' || (signed && next === '-.')))
          || parseNumericValue(next, format) !== undefined) {
          onValueChange(next);
        }
      }}
    />
  );
}
