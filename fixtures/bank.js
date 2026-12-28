const assert = require('node:assert/strict')
const { PayOS } = require('@payos/node')
const { randomUUID } = require('node:crypto')

// Inject transport only. Both SDK requests and responses still use the payOS signatures.
function bank() {
  const checksumKey = randomUUID()
  const links = new Map()
  const origin = 'https://test.example'
  const sign = (data) => client.crypto.createSignatureFromObj(data, checksumKey)
  const client = new PayOS({
    clientId: randomUUID(),
    apiKey: randomUUID(),
    checksumKey,
    logLevel: 'off',
    maxRetries: 0,
    fetch: async (url, options) => {
      const path = new URL(url).pathname
      let data
      if (path === '/v2/payment-requests') {
        const body = JSON.parse(options.body)
        assert.equal(body.signature, await client.crypto.createSignatureOfPaymentRequest(body, checksumKey))
        const { orderCode, amount, description, expiredAt } = body
        assert.equal(body.returnUrl, origin + '/?payment=' + orderCode)
        assert.equal(body.cancelUrl, body.returnUrl + '&back=1')
        const id = randomUUID()
        data = {
          orderCode,
          amount,
          currency: 'VND',
          description,
          paymentLinkId: id,
          status: 'PENDING',
          expiredAt,
          checkoutUrl: 'https://pay.payos.vn/web/' + id,
          qrCode: 'TEST ONLY',
          accountNumber: '123',
          accountName: 'TEST',
        }
        links.set(orderCode, {
          id,
          orderCode,
          amount,
          status: 'PENDING',
          amountPaid: 0,
          amountRemaining: amount,
          transactions: [],
        })
      } else {
        data = links.get(+path.split('/')[3])
        if (path.endsWith('/cancel')) data.status = 'CANCELLED'
      }
      return Response.json({ code: '00', data, signature: await sign(data) })
    },
  })
  async function event(code, patch = {}) {
    const { amount, id } = links.get(code)
    const data = {
      orderCode: code,
      amount,
      paymentLinkId: id,
      code: '00',
      currency: 'VND',
      desc: 'OK',
      accountNumber: '123',
      description: 'TEST',
      reference: 'TX' + code,
      transactionDateTime: '2025-01-01 10:00:00',
      ...patch,
    }
    return { success: true, code: '00', data, signature: await sign(data) }
  }
  return { client, origin, event, links }
}

module.exports = bank
