export function isCode(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= 5;
}
