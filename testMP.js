require('dotenv').config();
const { MercadoPagoConfig, Preference } = require('mercadopago');

const client = new MercadoPagoConfig({ accessToken: process.env.MP_ACCESS_TOKEN || 'TEST-3392435552319080-050410-b1d556bd16d2b6dbb6df6528d22bb1ba-1798363717' });
const preference = new Preference(client);

preference.create({
  body: {
    items: [{ title: 'Test', quantity: 1, unit_price: 10, currency_id: 'ARS' }],
    back_urls: {
      success: 'http://127.0.0.1:5173/booking-success',
      pending: 'http://127.0.0.1:5173/booking-pending',
      failure: 'http://127.0.0.1:5173/booking-failure'
    },
    auto_return: 'approved'
  }
}).then(r => console.log('SUCCESS:', r.init_point)).catch(e => console.error('ERROR:', e));
