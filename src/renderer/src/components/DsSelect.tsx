import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';

export interface DsSelectOption {
  value: string;
  label: string;
}

export interface DsSelectProps {
  value: string;
  options: DsSelectOption[];
  onValueChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
}

export function DsSelect({
  value,
  options,
  onValueChange,
  ariaLabel,
  placeholder,
  disabled = false,
  compact = false,
}: DsSelectProps) {
  return (
    <Select.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <Select.Trigger
        className={`ds-select-trigger ${compact ? 'ds-select-compact' : ''}`}
        title={options.find(option => option.value === value)?.label || placeholder}
        aria-label={ariaLabel}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon className="ds-select-chevron">
          <ChevronDown size={14} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="ds-select-content"
          position="popper"
          sideOffset={6}
          align="start"
          collisionPadding={12}
        >
          <Select.Viewport className="ds-select-viewport">
            {options.map((opt) => (
              <Select.Item key={opt.value} value={opt.value} className="ds-select-item">
                <Select.ItemText>{opt.label}</Select.ItemText>
                <Select.ItemIndicator className="ds-select-check">
                  <Check size={13} />
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
