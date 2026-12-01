import { AppConfig } from '../../config';
import { sendNotification } from '../../notification-email';
import { Attempt } from '../../notification-store';

const config: AppConfig = {
    environment: 'production',
    region: 'us-east-1',
    tableName: 'service-orders',
    resendApiKey: 'test-key',
    resendFromEmail: 'sender@example.com',
    corsAllowedOrigin: 'https://example.com',
};

const attempt: Attempt = {
    id: 'attempt',
    operation: 'close',
    createdAt: '2026-11-30T12:00:00Z',
    closingTime: '17:00',
    cancellationReason: null,
    order: {
        id: 'order',
        technicianCode: 'T1',
        clientCode: 'C1',
        date: '2026-11-30',
        referenceCode: 'AB30',
        status: 'rascunho',
        openingTime: '08:00',
        closingTime: '17:00',
        intervals: [
            { start: '12:00', end: '13:00' },
            { start: '15:00', end: '15:15' },
        ],
        text: 'Primeira linha\n<script>alert("teste")</script>',
        cancellationReason: null,
        notificationState: 'in_progress',
        createdAt: '2026-11-30T12:00:00Z',
        updatedAt: '2026-11-30T12:00:00Z',
    },
};

afterEach(() => jest.restoreAllMocks());

it('envia fechamento formatado em HTML e texto, preservando dados e escapando conteúdo', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{"id":"message"}', { status: 200 }));
    const result = await sendNotification(
        config,
        attempt,
        { name: 'Ana & <Bia>', email: 'tech@example.com' },
        'client@example.com',
        465,
    );
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));

    expect(result).toEqual({ state: 'accepted', messageId: 'message' });
    expect(sent).toMatchObject({
        from: 'sender@example.com',
        to: ['client@example.com'],
        cc: ['tech@example.com'],
        subject: 'OS AB30',
    });
    expect(sent.text).toContain('Texto da OS:\nPrimeira linha\n<script>alert("teste")</script>');
    expect(sent.html).toContain('OS AB30');
    expect(sent.html).toContain('Ana &amp; &lt;Bia&gt;');
    expect(sent.html).toContain('2026-11-30');
    expect(sent.html).toContain('08:00');
    expect(sent.html).toContain('12:00 - 13:00');
    expect(sent.html).toContain('15:00 - 15:15');
    expect(sent.html).toContain('17:00');
    expect(sent.html).toContain('7h 45min');
    expect(sent.html).toContain('Primeira linha<br>&lt;script&gt;alert(&quot;teste&quot;)&lt;/script&gt;');
    expect(sent.html).not.toContain('<script>');
});

it('mantém o conteúdo de cancelamento sem aplicar o template de fechamento', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await sendNotification(
        config,
        { ...attempt, operation: 'cancel', cancellationReason: 'Motivo' },
        { name: 'Ana', email: 'tech@example.com' },
        'client@example.com',
        null,
    );
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));

    expect(sent.subject).toBe('OS CANCELADA');
    expect(sent.text).toContain('Motivo: Motivo');
    expect(sent.html).toBeUndefined();
});

it('formata o fechamento sem intervalos', async () => {
    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await sendNotification(
        config,
        { ...attempt, order: { ...attempt.order, intervals: [] } },
        { name: 'Ana', email: 'tech@example.com' },
        'client@example.com',
        540,
    );
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));

    expect(sent.html).not.toContain('Intervalo');
    expect(sent.html).toContain('9h 00min');
    expect(sent.text).toContain('Total: 9h 00min');
});
