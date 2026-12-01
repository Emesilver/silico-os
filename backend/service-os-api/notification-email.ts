import { AppConfig } from './config';
import { Attempt } from './notification-store';

export type SendResult = { state: 'accepted'; messageId: string | null } | { state: 'failed' } | { state: 'unknown' };

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => {
        switch (character) {
            case '&':
                return '&amp;';
            case '<':
                return '&lt;';
            case '>':
                return '&gt;';
            case '"':
                return '&quot;';
            default:
                return '&#39;';
        }
    });
}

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
                  '',
                  `Técnico: ${technician.name}`,
                  `Data: ${order.date}`,
                  '',
                  `Abertura: ${order.openingTime}`,
                  ...order.intervals.map((interval) => `Intervalo: ${interval.start} - ${interval.end}`),
                  `Fechamento: ${order.closingTime}`,
                  `Total: ${total}`,
                  '',
                  `Texto da OS:\n${order.text}`,
              ].join('\n')
            : [
                  'OS CANCELADA',
                  `Técnico: ${technician.name}`,
                  `Data: ${order.date}`,
                  `Motivo: ${attempt.cancellationReason}`,
              ].join('\n');
    const html =
        attempt.operation === 'close'
            ? [
                  '<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f3f4f6;font-family:Arial,sans-serif;color:#1f2937;">',
                  '<table role="presentation" style="width:100%;max-width:600px;margin:0 auto;border-collapse:collapse;background:#ffffff;">',
                  '<tr><td style="padding:24px;">',
                  '<p style="margin:0 0 8px;color:#4b5563;font-size:14px;">Ordem de serviço</p>',
                  `<h1 style="margin:0 0 24px;font-size:24px;">OS ${escapeHtml(order.referenceCode)}</h1>`,
                  '<table role="presentation" style="width:100%;border-collapse:collapse;font-size:15px;line-height:1.5;">',
                  ...[
                      ['Técnico', technician.name],
                      ['Data', order.date],
                      ['Abertura', order.openingTime ?? ''],
                      ...order.intervals.map((interval) => ['Intervalo', `${interval.start} - ${interval.end}`]),
                      ['Fechamento', order.closingTime ?? ''],
                      ['Total', total],
                  ].map(
                      ([label, value]) =>
                          `<tr><td style="padding:6px 12px 6px 0;color:#4b5563;vertical-align:top;">${escapeHtml(
                              label,
                          )}</td><td style="padding:6px 0;vertical-align:top;">${escapeHtml(value)}</td></tr>`,
                  ),
                  '</table>',
                  '<h2 style="margin:24px 0 8px;font-size:16px;">Texto da OS</h2>',
                  `<div style="font-size:15px;line-height:1.5;white-space:pre-wrap;">${escapeHtml(
                      order.text ?? '',
                  ).replace(/\r\n|\r|\n/g, '<br>')}</div>`,
                  '</td></tr></table></body></html>',
              ].join('')
            : undefined;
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
                ...(html ? { html } : {}),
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
