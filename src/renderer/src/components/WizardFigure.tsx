import { Hub, Padlock, Relay, Router } from '@lucasmarkes/hairline/react';

const figures = [Hub, Padlock, Relay, Router] as const;

export function WizardFigure({ step = 0 }: { step?: 0 | 1 | 2 | 3 }) {
  const Figure = figures[step];
  return (
    <div className="wizard-figure" aria-hidden="true">
      <Figure theme="auto" intensity={step ? 0.45 : 0.4} tabIndex={-1} />
    </div>
  );
}
