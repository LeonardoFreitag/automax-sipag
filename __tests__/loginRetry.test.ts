import { withLoginRetry } from '../src/api/loginRetry';

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

describe('login com falha passageira da API (5xx)', () => {
  const sleep = jest.fn(async () => undefined);
  beforeEach(() => sleep.mockClear());

  it('500 no primeiro login (dois logins no mesmo segundo) → repete e entra', async () => {
    const request = jest.fn().mockRejectedValueOnce(httpError(500)).mockResolvedValue('token');
    const onRetry = jest.fn();
    await expect(withLoginRetry(request, { sleep, onRetry })).resolves.toBe('token');
    expect(request).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledWith(500, 2, 3);
  });

  it('espera mais de 1 s entre as tentativas', async () => {
    const request = jest
      .fn()
      .mockRejectedValueOnce(httpError(500))
      .mockRejectedValueOnce(httpError(502))
      .mockResolvedValue('ok');
    await withLoginRetry(request, { sleep });
    expect(sleep).toHaveBeenCalledTimes(2);
    (sleep.mock.calls as unknown as number[][]).forEach(([ms]) => expect(ms).toBeGreaterThan(1000));
  });

  it('três 500 seguidos → devolve o erro (o motor tenta de novo no ciclo seguinte)', async () => {
    const request = jest.fn().mockRejectedValue(httpError(500));
    await expect(withLoginRetry(request, { sleep })).rejects.toThrow('HTTP 500');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('credencial inválida (401/400) e falta de rede não são repetidas', async () => {
    for (const error of [httpError(401), httpError(400), new Error('Network Error')]) {
      const request = jest.fn().mockRejectedValue(error);
      await expect(withLoginRetry(request, { sleep })).rejects.toBe(error);
      expect(request).toHaveBeenCalledTimes(1);
    }
    expect(sleep).not.toHaveBeenCalled();
  });
});
