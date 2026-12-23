export const inputStyle =
  "min-w-0 w-full rounded-[10px] border border-border-warm bg-surface px-3 py-2 text-sm font-normal text-ink placeholder:text-muted transition-colors hover:border-[#CFC5BC] focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-canvas disabled:opacity-60";

export const labelStyle = "flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-ink";

const buttonStyle =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-[10px] px-4 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50";

export const primaryButton = `${buttonStyle} bg-primary font-semibold text-white hover:bg-primary-hover`;
export const secondaryButton = `${buttonStyle} border border-border-warm bg-surface font-medium text-ink hover:border-[#CFC5BC] hover:bg-canvas`;
export const dangerButton = `${buttonStyle} bg-danger font-semibold text-white hover:bg-danger/90`;

export const iconButton =
  "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-sm) text-muted transition-colors hover:bg-canvas hover:text-ink disabled:cursor-not-allowed disabled:opacity-45";

export const rowAction =
  "inline-flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-(--radius-sm) border border-border-warm bg-surface px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";
