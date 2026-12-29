export const Html = ({ html, className }: { html: string; className?: string }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
export const Inline = ({ html }: { html: string }) => <span dangerouslySetInnerHTML={{ __html: html }} />;
export const plural = (n: number, one: string, few: string, many: string) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };
export const num = (n: number) => Math.round(n).toLocaleString('ru-RU');
