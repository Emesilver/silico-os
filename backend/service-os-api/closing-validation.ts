import { isLocalDate, isLocalTime } from './local-time';
import { ServiceOrder } from './service-orders-store';

export class InvalidClosingOrder extends Error {}

function minutes(time: string): number {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
}

export function closingTotalMinutes(order: ServiceOrder, closingTime: string): number {
    if (
        !isLocalDate(order.date) ||
        !isLocalTime(order.openingTime) ||
        !isLocalTime(closingTime) ||
        typeof order.text !== 'string' ||
        !order.text.trim()
    )
        throw new InvalidClosingOrder();
    const opening = minutes(order.openingTime);
    const closing = minutes(closingTime);
    if (closing <= opening) throw new InvalidClosingOrder();
    const intervals = order.intervals.map(({ start, end }) => {
        if (!isLocalTime(start) || !isLocalTime(end)) throw new InvalidClosingOrder();
        const from = minutes(start);
        const to = minutes(end);
        if (from >= to || from < opening || to > closing) throw new InvalidClosingOrder();
        return { from, to };
    });
    intervals.sort((a, b) => a.from - b.from);
    let total = closing - opening;
    for (let i = 0; i < intervals.length; i++) {
        if (i > 0 && intervals[i].from < intervals[i - 1].to) throw new InvalidClosingOrder();
        total -= intervals[i].to - intervals[i].from;
    }
    return total;
}
