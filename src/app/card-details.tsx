import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export function CardDetails({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    const button = trigger.current;
    const popover = panel.current;
    if (!open || !button || !popover) return;
    const workspace = button.closest('.workspace-main');
    function position() {
      if (!button || !popover) return;
      const edge = 12;
      const anchor = button.getBoundingClientRect();
      const { height, width } = popover.getBoundingClientRect();
      const below = anchor.bottom + 6;
      const top = below + height + edge <= window.innerHeight ? below : anchor.top - height - 6;
      popover.style.top = `${Math.max(edge, top)}px`;
      popover.style.left = `${Math.max(edge, Math.min(anchor.left, window.innerWidth - width - edge))}px`;
    }
    const observer = new ResizeObserver(position);
    observer.observe(popover);
    const dismiss = () => popover.hidePopover();
    workspace?.addEventListener('scroll', dismiss);
    window.addEventListener('resize', dismiss);
    position();
    return () => {
      observer.disconnect();
      workspace?.removeEventListener('scroll', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  return <div className="detail-action">
    <button type="button" ref={trigger} popoverTarget={id} aria-expanded={open}>{title}</button>
    <div ref={panel} id={id} popover="auto" role="region" aria-label={title} className="overview-details"
      onToggle={(event) => setOpen(event.newState === 'open')}>
      <header><strong>{title}</strong>
        <button type="button" popoverTarget={id} popoverTargetAction="hide" aria-label="关闭明细">×</button>
      </header>
      {children}
    </div>
  </div>;
}
