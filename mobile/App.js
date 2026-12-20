import { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, FlatList, ScrollView, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

const API = 'http://192.168.1.12:3000/api';
const clp = n => '$' + n.toLocaleString('es-CL');
const TALLAS = ['S', 'M', 'L', 'XL'];
const FORM_VACIO = { nombre: '', direccion: '', comuna: '', telefono: '' };

export default function App() {
  const [pantalla, setPantalla] = useState('catalogo');
  const [productos, setProductos] = useState([]);
  const [carrito, setCarrito] = useState([]);
  const [tallas, setTallas] = useState({});
  const [busca, setBusca] = useState('');
  const [form, setForm] = useState(FORM_VACIO);
  const [msg, setMsg] = useState('');
  const [pagoWeb, setPagoWeb] = useState(null);
  const [resultado, setResultado] = useState(null);

  const cargar = () => {
    fetch(API + '/productos')
      .then(r => r.json())
      .then(d => { setProductos(d); setMsg(''); })
      .catch(() => setMsg('No se pudo conectar con el servidor.'));
  };
  useEffect(cargar, []);

  const prod = id => productos.find(p => p.id === id);
  const cantDe = id => carrito.filter(i => i.id === id).reduce((s, i) => s + i.cant, 0);
  const sub = carrito.reduce((s, i) => s + prod(i.id).precio * i.cant, 0);
  const desp = carrito.length ? 3990 : 0;
  const unidades = carrito.reduce((s, i) => s + i.cant, 0);

  const agregar = p => {
    if (cantDe(p.id) >= p.stock) { setMsg('No hay más stock de ' + p.nombre + '.'); return; }
    setMsg('');
    const talla = tallas[p.id] || 'M';
    const hay = carrito.find(i => i.id === p.id && i.talla === talla);
    setCarrito(hay
      ? carrito.map(i => (i === hay ? { ...i, cant: i.cant + 1 } : i))
      : [...carrito, { id: p.id, talla, cant: 1 }]);
  };

  const cambiar = (idx, d) => {
    const it = carrito[idx];
    if (d > 0 && cantDe(it.id) >= prod(it.id).stock) { setMsg('No hay más stock.'); return; }
    setMsg('');
    setCarrito(carrito.map((x, i) => (i === idx ? { ...x, cant: x.cant + d } : x)).filter(x => x.cant > 0));
  };

  // Crea el pedido en el servidor y abre Webpay dentro de la app
  const confirmar = async () => {
    if (!carrito.length) { setMsg('Agrega al menos un producto.'); return; }
    if (Object.values(form).some(v => !v.trim())) { setMsg('Completa todos los datos de despacho.'); return; }
    try {
      const r = await fetch(API + '/pedidos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cliente: form, pago: 'Webpay', items: carrito })
      });
      const data = await r.json();
      if (!r.ok) { setMsg(data.error || 'No se pudo iniciar el pago.'); return; }
      setMsg('');
      setPagoWeb({ url: data.url, token: data.token });
      setPantalla('pagar');
    } catch (e) {
      setMsg('No se pudo conectar con el servidor.');
    }
  };

  // Se llama cuando Webpay devuelve al cliente a la tienda con el resultado
  const terminarPago = url => {
    const get = k => {
      const m = url.match(new RegExp('[?&]' + k + '=([^&#]*)'));
      return m ? decodeURIComponent(m[1]) : null;
    };
    const estado = get('pago') || 'error';
    setResultado({ estado, pedido: get('pedido'), total: Number(get('total') || 0) });
    if (estado === 'ok') { setCarrito([]); setForm(FORM_VACIO); }
    setPagoWeb(null);
    setPantalla('listo');
    cargar();
  };

  const lista = productos.filter(p => p.nombre.toLowerCase().includes(busca.toLowerCase()));
  const titulos = { ok: 'Pago aprobado', rechazado: 'Pago rechazado', cancelado: 'Pago cancelado', error: 'Error en el pago' };

  return (
    <View style={s.app}>
      <View style={s.top}>
        <Text style={s.logo}>URBANA STORE</Text>
        <View style={s.nav}>
          <TouchableOpacity onPress={() => setPantalla('catalogo')}>
            <Text style={[s.navTxt, pantalla === 'catalogo' && s.navOn]}>Catálogo</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setPantalla('carrito')}>
            <Text style={[s.navTxt, (pantalla === 'carrito' || pantalla === 'checkout') && s.navOn]}>Carrito ({unidades})</Text>
          </TouchableOpacity>
        </View>
      </View>

      {msg !== '' && <Text style={s.error}>{msg}</Text>}

      {pantalla === 'catalogo' && (
        <View style={{ flex: 1 }}>
          <TextInput style={s.input} placeholder="Buscar productos" value={busca} onChangeText={setBusca} />
          <FlatList
            data={lista}
            keyExtractor={p => String(p.id)}
            numColumns={2}
            contentContainerStyle={{ padding: 8 }}
            renderItem={({ item: p }) => (
              <View style={s.card}>
                <View style={s.img}><Text style={s.imgTxt}>{p.cat}</Text></View>
                <Text style={s.nombre}>{p.nombre}</Text>
                <Text style={s.precio}>{clp(p.precio)}</Text>
                <Text style={s.stock}>{p.stock > 0 ? 'Stock: ' + p.stock : 'Agotado'}</Text>
                <View style={s.tallas}>
                  {TALLAS.map(t => (
                    <TouchableOpacity key={t} onPress={() => setTallas({ ...tallas, [p.id]: t })}
                      style={[s.chip, (tallas[p.id] || 'M') === t && s.chipOn]}>
                      <Text style={(tallas[p.id] || 'M') === t ? s.chipTxtOn : s.chipTxt}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <TouchableOpacity style={[s.btn, p.stock < 1 && s.btnOff]} disabled={p.stock < 1} onPress={() => agregar(p)}>
                  <Text style={s.btnTxt}>Agregar</Text>
                </TouchableOpacity>
              </View>
            )}
          />
        </View>
      )}

      {pantalla === 'carrito' && (
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <Text style={s.h2}>Carrito de compras</Text>
          {carrito.length === 0 && <Text style={s.gris}>Tu carrito está vacío. Agrega un producto del catálogo.</Text>}
          {carrito.map((it, i) => (
            <View key={it.id + '-' + it.talla} style={s.fila}>
              <View style={{ flex: 1 }}>
                <Text style={s.nombre}>{prod(it.id).nombre}</Text>
                <Text style={s.gris}>Talla {it.talla} · {clp(prod(it.id).precio)}</Text>
              </View>
              <TouchableOpacity style={s.mini} onPress={() => cambiar(i, -1)}><Text style={s.miniTxt}>-</Text></TouchableOpacity>
              <Text style={s.cant}>{it.cant}</Text>
              <TouchableOpacity style={s.mini} onPress={() => cambiar(i, 1)}><Text style={s.miniTxt}>+</Text></TouchableOpacity>
            </View>
          ))}
          <View style={s.resumen}>
            <View style={s.fila2}><Text>Subtotal</Text><Text>{clp(sub)}</Text></View>
            <View style={s.fila2}><Text>Despacho</Text><Text>{clp(desp)}</Text></View>
            <View style={s.fila2}><Text style={s.total}>Total</Text><Text style={s.total}>{clp(sub + desp)}</Text></View>
          </View>
          <TouchableOpacity style={[s.btn, !carrito.length && s.btnOff]} disabled={!carrito.length} onPress={() => { setMsg(''); setPantalla('checkout'); }}>
            <Text style={s.btnTxt}>Continuar al pago</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {pantalla === 'checkout' && (
        <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
          <Text style={s.h2}>Datos de despacho</Text>
          {['nombre', 'direccion', 'comuna', 'telefono'].map(c => (
            <TextInput key={c} style={s.input} placeholder={c.charAt(0).toUpperCase() + c.slice(1)}
              keyboardType={c === 'telefono' ? 'phone-pad' : 'default'}
              value={form[c]} onChangeText={v => setForm({ ...form, [c]: v })} />
          ))}
          <Text style={[s.gris, { marginTop: 16 }]}>El pago se realiza con tarjeta a través de Webpay Plus (ambiente de pruebas).</Text>
          <Text style={[s.total, { marginVertical: 12 }]}>Total: {clp(sub + desp)}</Text>
          <TouchableOpacity style={s.btn} onPress={confirmar}><Text style={s.btnTxt}>Pagar con Webpay</Text></TouchableOpacity>
        </ScrollView>
      )}

      {pantalla === 'pagar' && pagoWeb && (
        <View style={{ flex: 1 }}>
          <TouchableOpacity style={s.cancelar} onPress={() => { setPagoWeb(null); setPantalla('carrito'); }}>
            <Text style={s.cancelarTxt}>Cancelar pago</Text>
          </TouchableOpacity>
          <WebView
            originWhitelist={['*']}
            source={{ html: '<html><body onload="document.forms[0].submit()"><form method="POST" action="' + pagoWeb.url + '"><input type="hidden" name="token_ws" value="' + pagoWeb.token + '" /></form><p style="font-family:sans-serif;padding:24px">Conectando con Webpay...</p></body></html>' }}
            javaScriptEnabled
            domStorageEnabled
            thirdPartyCookiesEnabled
            sharedCookiesEnabled
            setSupportMultipleWindows={false}
            userAgent="Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
            onShouldStartLoadWithRequest={req => {
              if (req.url.includes(':3000/?pago=')) { terminarPago(req.url); return false; }
              return true;
            }}
            style={{ flex: 1 }}
          />
        </View>
      )}

      {pantalla === 'listo' && resultado && (
        <View style={{ padding: 24 }}>
          <Text style={s.h2}>{titulos[resultado.estado] || titulos.error}</Text>
          {resultado.estado === 'ok' ? (
            <View>
              <Text style={s.gris}>Pedido #{resultado.pedido} confirmado</Text>
              <Text style={s.gris}>Total pagado: {clp(resultado.total)}</Text>
            </View>
          ) : (
            <Text style={s.gris}>No se completó el pago. Tu carrito sigue guardado para intentarlo de nuevo.</Text>
          )}
          <TouchableOpacity style={[s.btn, { marginTop: 20 }]} onPress={() => setPantalla(resultado.estado === 'ok' ? 'catalogo' : 'carrito')}>
            <Text style={s.btnTxt}>{resultado.estado === 'ok' ? 'Volver al catálogo' : 'Volver al carrito'}</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  app: { flex: 1, backgroundColor: '#fff', paddingTop: 44 },
  top: { paddingHorizontal: 16, paddingBottom: 10, borderBottomWidth: 2, borderColor: '#111' },
  logo: { fontSize: 20, fontWeight: '800', color: '#111' },
  nav: { flexDirection: 'row', gap: 20, marginTop: 8 },
  navTxt: { fontSize: 15, color: '#6b6b6b', fontWeight: '600' },
  navOn: { color: '#FF5A36' },
  error: { backgroundColor: '#fdecea', padding: 10, margin: 12, borderRadius: 6 },
  input: { borderWidth: 1, borderColor: '#bdbdbd', borderRadius: 6, padding: 10, marginHorizontal: 12, marginTop: 12, fontSize: 15 },
  card: { flex: 1, margin: 6, borderWidth: 1, borderColor: '#e5e5e5', borderRadius: 8, padding: 10 },
  img: { height: 90, backgroundColor: '#e5e5e5', borderRadius: 4, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  imgTxt: { color: '#6b6b6b', fontSize: 12 },
  nombre: { fontWeight: '700', fontSize: 14, color: '#111' },
  precio: { color: '#6b6b6b', marginTop: 2 },
  stock: { color: '#6b6b6b', fontSize: 12, marginBottom: 6 },
  tallas: { flexDirection: 'row', gap: 4, marginBottom: 8 },
  chip: { borderWidth: 1, borderColor: '#bdbdbd', borderRadius: 4, paddingVertical: 4, paddingHorizontal: 7 },
  chipOn: { backgroundColor: '#111', borderColor: '#111' },
  chipTxt: { fontSize: 12, color: '#111' },
  chipTxtOn: { fontSize: 12, color: '#fff' },
  btn: { backgroundColor: '#FF5A36', borderRadius: 6, padding: 12, alignItems: 'center' },
  btnOff: { backgroundColor: '#bdbdbd' },
  btnTxt: { color: '#fff', fontWeight: '700', fontSize: 15 },
  h2: { fontSize: 20, fontWeight: '700', marginBottom: 10, marginTop: 6, color: '#111' },
  gris: { color: '#6b6b6b' },
  fila: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderColor: '#e5e5e5' },
  mini: { width: 32, height: 32, borderWidth: 1, borderColor: '#111', borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  miniTxt: { fontWeight: '700', fontSize: 16 },
  cant: { marginHorizontal: 10, fontSize: 16 },
  resumen: { marginVertical: 16 },
  fila2: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  total: { fontWeight: '700', fontSize: 17 },
  cancelar: { padding: 12, alignItems: 'center', borderBottomWidth: 1, borderColor: '#e5e5e5' },
  cancelarTxt: { color: '#FF5A36', fontWeight: '700' }
});