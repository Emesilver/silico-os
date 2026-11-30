import { closingTotalMinutes, InvalidClosingOrder } from '../../closing-validation';
import { ServiceOrder } from '../../service-orders-store';

const order: ServiceOrder = {
    id: 'id',
    technicianCode: 'T1',
    clientCode: 'C1',
    date: '2026-11-30',
    referenceCode: 'AB30',
    status: 'rascunho',
    openingTime: '08:00',
    closingTime: null,
    intervals: [],
    text: 'serviço',
    cancellationReason: null,
    notificationState: 'none',
    createdAt: '2026-11-30T12:00:00Z',
    updatedAt: '2026-11-30T12:00:00Z',
};

it('calcula a duração descontando intervalos fora de ordem e adjacentes', () => {
    expect(
        closingTotalMinutes(
            {
                ...order,
                intervals: [
                    { start: '12:30', end: '13:00' },
                    { start: '12:00', end: '12:30' },
                ],
            },
            '17:00',
        ),
    ).toBe(480);
});

it.each([
    [{ openingTime: null }, '17:00'],
    [{ text: '  ' }, '17:00'],
    [{ date: '2026-02-29' }, '17:00'],
    [{}, '08:00'],
    [{}, '17:01'],
    [{ intervals: [{ start: '09:00' }] }, '17:00'],
    [{ intervals: [{ start: '09:00', end: '09:00' }] }, '17:00'],
    [{ intervals: [{ start: '07:45', end: '09:00' }] }, '17:00'],
    [{ intervals: [{ start: '16:00', end: '17:15' }] }, '17:00'],
    [
        {
            intervals: [
                { start: '10:00', end: '11:00' },
                { start: '10:45', end: '11:15' },
            ],
        },
        '17:00',
    ],
])('rejeita dados inválidos para fechamento', (changes, closingTime) => {
    expect(() => closingTotalMinutes({ ...order, ...changes }, closingTime)).toThrow(InvalidClosingOrder);
});
