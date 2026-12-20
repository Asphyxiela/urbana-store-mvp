const express = require('express');
const cors = require('cors');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { WebpayPlus, Options, IntegrationApiKeys, IntegrationCommerceCodes, Environment } = require('transbank-sdk');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Webpay Plus en ambiente de integración (pruebas, sin dinero real)
const webpay = new WebpayPlus.Transaction(
  new Options(IntegrationCommerceCodes.WEBPAY_PLUS, IntegrationApiKeys.WEBPAY, Environment.Integration)
);

// Base de datos
const db = new DatabaseSync(path.join(__dirname, 'tienda.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS productos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    cat TEXT NOT NULL,
    precio INTEGER NOT NULL,
    stock INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha TEXT NOT NULL,
    nombre TEXT NOT NULL,
    direccion TEXT NOT NULL,
    comuna TEXT NOT NULL,
    telefono TEXT NOT NULL,
    pago TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    despacho INTEGER NOT NULL,
    total INTEGER NOT NULL,
    estado TEXT NOT NULL DEFAULT 'Pendiente de pago',
    pago_estado TEXT NOT NULL DEFAULT 'Pendiente',
    buy_order TEXT,
    token TEXT,
    codigo_autorizacion TEXT,
    tarjeta TEXT
  );
  CREATE TABLE IF NOT EXISTS pedido_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pedido_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL,
    talla TEXT NOT NULL,
    cant INTEGER NOT NULL,
    precio_unit INTEGER NOT NULL
  );
`);

if (db.prepare('SELECT COUNT(*) AS n FROM productos').get().n === 0) {
  const ins = db.prepare('INSERT INTO productos (nombre, cat, precio, stock) VALUES (?, ?, ?, ?)');
  [
    ['Polerón oversize', 'Polerones', 29990, 20],
    ['Polera básica', 'Poleras', 12990, 20],
    ['Jeans recto', 'Pantalones', 34990, 20],
    ['Polerón canguro', 'Polerones', 27990, 20],
    ['Polera estampada', 'Poleras', 14990, 20],
    ['Pantalón cargo', 'Pantalones', 32990, 20]
  ].forEach(p => ins.run(...p));
}

const DESPACHO = 3990;
const ESTADOS = ['Recibido', 'Preparado', 'Enviado'];

// Catálogo
app.get('/api/productos', (req, res) => {
  res.json(db.prepare('SELECT * FROM productos').all());
});

// Crear pedido e iniciar el pago en Webpay
app.post('/api/pedidos', async (req, res) => {
  const { cliente = {}, pago, items } = req.body;
  const { nombre, direccion, comuna, telefono } = cliente;
  if (!nombre || !direccion || !comuna || !telefono) {
    return res.status(400).json({ error: 'Faltan datos de despacho.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'El carrito está vacío.' });
  }

  const getProd = db.prepare('SELECT * FROM productos WHERE id = ?');
  const lineas = [];
  const usado = {};
  for (const it of items) {
    const p = getProd.get(Number(it.id));
    const cant = Number(it.cant);
    if (!p || !Number.isInteger(cant) || cant < 1) {
      return res.status(400).json({ error: 'Producto inválido.' });
    }
    usado[p.id] = (usado[p.id] || 0) + cant;
    if (usado[p.id] > p.stock) {
      return res.status(409).json({ error: 'Sin stock suficiente de ' + p.nombre + '.' });
    }
    lineas.push({ p, talla: String(it.talla || 'M'), cant });
  }

  const subtotal = lineas.reduce((s, l) => s + l.p.precio * l.cant, 0);
  const total = subtotal + DESPACHO;

  let pedidoId;
  try {
    db.exec('BEGIN');
    const r = db.prepare(
      'INSERT INTO pedidos (fecha, nombre, direccion, comuna, telefono, pago, subtotal, despacho, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(new Date().toISOString(), nombre, direccion, comuna, telefono, pago || 'Webpay', subtotal, DESPACHO, total);
    pedidoId = Number(r.lastInsertRowid);
    const insItem = db.prepare(
      'INSERT INTO pedido_items (pedido_id, producto_id, talla, cant, precio_unit) VALUES (?, ?, ?, ?, ?)'
    );
    for (const l of lineas) insItem.run(pedidoId, l.p.id, l.talla, l.cant, l.p.precio);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.error(e);
    return res.status(500).json({ error: 'No se pudo guardar el pedido.' });
  }

  // Crear la transacción en Webpay (el stock se descuenta recién cuando el pago es aprobado)
  try {
    const buyOrder = 'P' + pedidoId + '-' + Date.now().toString(36);
    const base = req.protocol + '://' + req.get('host');
    const t = await webpay.create(buyOrder, 'S' + pedidoId, total, base + '/api/pagos/retorno');
    db.prepare('UPDATE pedidos SET buy_order = ?, token = ? WHERE id = ?').run(buyOrder, t.token, pedidoId);
    res.status(201).json({ id: pedidoId, subtotal, despacho: DESPACHO, total, estado: 'Pendiente de pago', token: t.token, url: t.url });
  } catch (e) {
    console.error(e);
    db.prepare("UPDATE pedidos SET pago_estado = 'Error', estado = 'Error de pago' WHERE id = ?").run(pedidoId);
    res.status(502).json({ error: 'No se pudo iniciar el pago con Webpay.' });
  }
});

// Retorno desde Webpay: confirma el pago y redirige a la tienda
app.all('/api/pagos/retorno', async (req, res) => {
  const p = { ...req.query, ...(req.body || {}) };
  try {
    if (p.token_ws) {
      const ped = db.prepare('SELECT * FROM pedidos WHERE token = ?').get(p.token_ws);
      if (!ped) return res.redirect('/?pago=error');
      if (ped.pago_estado === 'Pagado') return res.redirect('/?pago=ok&pedido=' + ped.id + '&total=' + ped.total);

      const r = await webpay.commit(p.token_ws);
      if (r.status === 'AUTHORIZED' && r.response_code === 0) {
        const items = db.prepare('SELECT producto_id, cant FROM pedido_items WHERE pedido_id = ?').all(ped.id);
        db.exec('BEGIN');
        db.prepare("UPDATE pedidos SET pago_estado = 'Pagado', estado = 'Recibido', codigo_autorizacion = ?, tarjeta = ? WHERE id = ?")
          .run(String(r.authorization_code || ''), String((r.card_detail && r.card_detail.card_number) || ''), ped.id);
        const baja = db.prepare('UPDATE productos SET stock = MAX(stock - ?, 0) WHERE id = ?');
        for (const i of items) baja.run(i.cant, i.producto_id);
        db.exec('COMMIT');
        return res.redirect('/?pago=ok&pedido=' + ped.id + '&total=' + ped.total);
      }
      db.prepare("UPDATE pedidos SET pago_estado = 'Rechazado', estado = 'Pago rechazado' WHERE id = ?").run(ped.id);
      return res.redirect('/?pago=rechazado&pedido=' + ped.id);
    }

    // Sin token_ws: el cliente anuló el pago o se acabó el tiempo
    const ped = db.prepare('SELECT * FROM pedidos WHERE buy_order = ?').get(String(p.TBK_ORDEN_COMPRA || ''));
    if (ped && ped.pago_estado === 'Pendiente') {
      db.prepare("UPDATE pedidos SET pago_estado = 'Cancelado', estado = 'Pago cancelado' WHERE id = ?").run(ped.id);
    }
    return res.redirect('/?pago=cancelado' + (ped ? '&pedido=' + ped.id : ''));
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    console.error(e);
    return res.redirect('/?pago=error');
  }
});

// Listar pedidos
app.get('/api/pedidos', (req, res) => {
  const pedidos = db.prepare('SELECT * FROM pedidos ORDER BY id DESC').all();
  const getItems = db.prepare(
    'SELECT i.talla, i.cant, i.precio_unit, p.nombre FROM pedido_items i JOIN productos p ON p.id = i.producto_id WHERE i.pedido_id = ?'
  );
  res.json(pedidos.map(p => ({ ...p, items: getItems.all(p.id) })));
});

// Cambiar estado de un pedido
app.patch('/api/pedidos/:id/estado', (req, res) => {
  const { estado } = req.body;
  if (!ESTADOS.includes(estado)) {
    return res.status(400).json({ error: 'Estado inválido.' });
  }
  const r = db.prepare('UPDATE pedidos SET estado = ? WHERE id = ?').run(estado, Number(req.params.id));
  if (r.changes === 0) return res.status(404).json({ error: 'Pedido no encontrado.' });
  res.json({ id: Number(req.params.id), estado });
});

// Sirve la web desde la misma URL
app.use(express.static(path.join(__dirname, '..', 'web')));

app.listen(3000, '0.0.0.0', () => {
  console.log('Servidor listo en http://localhost:3000');
});