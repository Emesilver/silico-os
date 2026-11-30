import { AppConfig } from './config';
import { Attempt } from './notification-store';

export type SendResult = { state: 'accepted'; messageId: string | null } | { state: 'failed' } | { state: 'unknown' };

export async function sendNotification(
    config: AppConfig,
    attempt: Attempt,
    technician: { name: string; email: string },
    clientEmail: string,
    totalMinutes: number | null,
): Promise<SendResult> {
    const order = attempt.order;
    const total =
        totalMinutes === null
            ? ''
            : `${Math.floor(totalMinutes / 60)}h ${String(totalMinutes % 60).padStart(2, '0')}min`;
    const text =
        attempt.operation === 'close'
            ? [
                  `OS ${order.referenceCode}`,
                  `Técnico: ${technician.name}`,
                  `Data: ${order.date}`,
                  `Abertura: ${order.openingTime}`,
                  ...order.intervals.map((interval) => `Intervalo: ${interval.start} - ${interval.end}`),
                  `Fechamento: ${order.closingTime}`,
                  `Total: ${total}`,
                  `Texto da OS: ${order.text}`,
              ].join('\n')
            : [
                  'OS CANCELADA',
                  `Técnico: ${technician.name}`,
                  `Data: ${order.date}`,
                  `Motivo: ${attempt.cancellationReason}`,
              ].join('\n');
    let response: Response;
    try {
        response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                from: config.resendFromEmail,
                to: [clientEmail],
                cc: [technician.email],
                subject: attempt.operation === 'close' ? `OS ${order.referenceCode}` : 'OS CANCELADA',
                text,
            }),
            signal: AbortSignal.timeout(10_000),
        });
    } catch (error) {
        console.error(
            'Resultado do envio de notificação desconhecido:',
            error instanceof Error ? error.name : 'erro desconhecido',
        );
        return { state: 'unknown' };
    }
    if (!response.ok) {
        return {
            state: response.status >= 400 && response.status < 500 && response.status !== 408 ? 'failed' : 'unknown',
        };
    }
    let messageId: string | null = null;
    try {
        const body: unknown = await response.json();
        if (body && typeof body === 'object' && 'id' in body && typeof body.id === 'string') messageId = body.id;
    } catch (error) {
        console.error(
            'Resposta de aceite do Resend sem identificador:',
            error instanceof Error ? error.name : 'erro desconhecido',
        );
    }
    return { state: 'accepted', messageId };
}
