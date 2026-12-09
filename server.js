const express = require('express');
const mysql = require('mysql2/promise');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const xlsx = require('xlsx');
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const app = express();

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.use(session({
  secret: process.env.SESSION_SECRET || 'bionexus_clave_secreta_2026',
  resave: false,
  saveUninitialized: false,
  cookie: { secure: false }
}));

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  timezone: '-08:00',
  allowPublicKeyRetrieval: true
});

if (!fs.existsSync('uploads')) fs.mkdirSync('uploads');
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname)
});
const upload = multer({ storage });

// ================= MIDDLEWARES DE SEGURIDAD Y ROLES =================
function estaAutenticado(req, res, next) {
  if (req.session.usuario) return next();
  return res.status(401).json({ error: 'No autenticado. Inicia sesión.' });
}

function soloAdmin(req, res, next) {
  if (req.session.usuario && req.session.usuario.rol === 'admin') return next();
  return res.status(403).json({ error: 'Acceso denegado: Se requiere rol Administrador.' });
}

function soloPersonalLab(req, res, next) {
  if (req.session.usuario && (req.session.usuario.rol === 'admin' || req.session.usuario.rol === 'laboratorista')) {
    return next();
  }
  return res.status(403).json({ error: 'Acceso exclusivo para personal de laboratorio.' });
}

// ================= INICIALIZAR DATOS BASE Y VISTA SQL =================
async function inicializarSistema() {
  try {
    // Asegurar que exista la vista SQL requerida
    await pool.query(`
      CREATE OR REPLACE VIEW vista_resumen_clinico AS
      SELECT 
        o.id_orden,
        p.nombre_completo AS paciente,
        p.correo,
        c.nombre_estudio,
        c.area_clinica,
        o.fecha_cita,
        o.hora_cita,
        o.fecha_toma,
        o.razon_medica,
        o.estado,
        o.estado_pago,
        o.metodo_pago,
        o.total_pagar,
        IFNULL(u.nombre, 'Sin asignar') AS laboratorista
      FROM ordenes_estudios o
      JOIN pacientes p ON o.id_paciente = p.id_paciente
      JOIN catalogo_estudios c ON o.id_estudio = c.id_estudio
      LEFT JOIN usuarios u ON o.id_laboratorista = u.id_usuario
    `);

    const usuariosBase = [
      { nombre: 'Aranza Garcia', correo: 'Aradmin@bionexus.com', pass: 'aranza123', rol: 'admin', puesto: 'Directora de Laboratorio', sueldo: 28000, sucursal: 'Sucursal Zona Río' },
      { nombre: 'QFB. Carlos Mendoza', correo: 'laboratorista@bionexus.com', pass: 'lab123', rol: 'laboratorista', puesto: 'Químico Analista Sr.', sueldo: 16500, sucursal: 'Sucursal Zona Río' },
      { nombre: 'Sofía Ramírez', correo: 'cliente@bionexus.com', pass: 'cliente123', rol: 'cliente', puesto: 'Paciente', sueldo: 0, sucursal: 'N/A' }
    ];

    for (const u of usuariosBase) {
      const hash = await bcrypt.hash(u.pass, 10);
      const [rows] = await pool.query('SELECT id_usuario FROM usuarios WHERE LOWER(correo) = LOWER(?)', [u.correo]);
      let idUser;
      if (rows.length === 0) {
        const [ins] = await pool.query(
          'INSERT INTO usuarios (nombre, correo, password, rol, puesto, sueldo_mensual, sucursal) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [u.nombre, u.correo, hash, u.rol, u.puesto, u.sueldo, u.sucursal]
        );
        idUser = ins.insertId;
      } else {
        idUser = rows[0].id_usuario;
        await pool.query('UPDATE usuarios SET password = ?, rol = ? WHERE id_usuario = ?', [hash, u.rol, idUser]);
      }

      if (u.rol === 'cliente') {
        const [pac] = await pool.query('SELECT id_paciente FROM pacientes WHERE id_usuario = ? OR LOWER(correo) = LOWER(?)', [idUser, u.correo]);
        if (pac.length === 0) {
          await pool.query(
            'INSERT INTO pacientes (id_usuario, nombre_completo, correo, telefono, tipo_sangre) VALUES (?, ?, ?, ?, ?)',
            [idUser, u.nombre, u.correo, '664-123-4567', 'O+']
          );
        }
      }
    }
    console.log('BioNexus listo: Admin, Laboratorista, Cliente y Vista SQL inicializados.');
  } catch (err) {
    console.error('Error inicializando datos base:', err.message);
  }
}
inicializarSistema();

// ================= AUTENTICACIÓN =================
app.get('/', (req, res) => {
  if (!req.session.usuario) return res.redirect('/login.html');
  if (req.session.usuario.rol === 'cliente') return res.redirect('/cliente.html');
  res.redirect('/index.html');
});

app.get('/api/sesion', (req, res) => {
  if (!req.session.usuario) return res.status(401).json({ error: 'Sin sesión' });
  res.json(req.session.usuario);
});

app.post('/login', async (req, res) => {
  try {
    const correo = (req.body.correo || '').trim();
    const password = req.body.password || '';
    const [rows] = await pool.query('SELECT * FROM usuarios WHERE LOWER(correo) = LOWER(?)', [correo]);
    if (rows.length === 0 || !(await bcrypt.compare(password, rows[0].password))) {
      return res.redirect('/login.html?error=1');
    }

    req.session.usuario = {
      id: rows[0].id_usuario,
      nombre: rows[0].nombre,
      correo: rows[0].correo,
      rol: rows[0].rol,
      sucursal: rows[0].sucursal || 'Sucursal Zona Río'
    };

    req.session.save(() => {
      if (rows[0].rol === 'cliente') return res.redirect('/cliente.html');
      res.redirect('/index.html');
    });
  } catch (err) {
    res.redirect('/login.html?error=1');
  }
});

app.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login.html');
});

app.post('/api/registro-publico', async (req, res) => {
  try {
    const { nombre, correo, password, rol, telefono } = req.body;
    const rolesPermitidos = ['admin', 'laboratorista', 'cliente'];
    const rolValido = rolesPermitidos.includes(rol) ? rol : 'cliente';
    const hash = await bcrypt.hash(password, 10);

    const [ins] = await pool.query(
      'INSERT INTO usuarios (nombre, correo, password, rol, telefono) VALUES (?, ?, ?, ?, ?)',
      [nombre.trim(), correo.trim(), hash, rolValido, telefono || '']
    );

    if (rolValido === 'cliente') {
      await pool.query(
        'INSERT INTO pacientes (id_usuario, nombre_completo, correo, telefono) VALUES (?, ?, ?, ?)',
        [ins.insertId, nombre.trim(), correo.trim(), telefono || '']
      );
    }

    res.json({ ok: true, mensaje: `¡Cuenta creada para ${nombre}! Ya puedes iniciar sesión.` });
  } catch (err) {
    res.status(400).json({ error: 'No se pudo registrar: ' + err.message });
  }
});

// ================= MÓDULO CLIENTE / PACIENTE =================
app.get('/api/cliente/mis-estudios', estaAutenticado, async (req, res) => {
  try {
    let [pac] = await pool.query(
      'SELECT * FROM pacientes WHERE id_usuario = ? OR LOWER(correo) = LOWER(?)',
      [req.session.usuario.id, req.session.usuario.correo]
    );
    if (pac.length === 0) {
      const [ins] = await pool.query(
        'INSERT INTO pacientes (id_usuario, nombre_completo, correo) VALUES (?, ?, ?)',
        [req.session.usuario.id, req.session.usuario.nombre, req.session.usuario.correo]
      );
      [pac] = await pool.query('SELECT * FROM pacientes WHERE id_paciente = ?', [ins.insertId]);
    }

    const [ordenes] = await pool.query(`
      SELECT o.*, c.nombre_estudio, c.area_clinica, c.preparacion
      FROM ordenes_estudios o
      JOIN catalogo_estudios c ON o.id_estudio = c.id_estudio
      WHERE o.id_paciente = ?
      ORDER BY o.creado_en DESC
    `, [pac[0].id_paciente]);

    const [catalogo] = await pool.query('SELECT * FROM catalogo_estudios ORDER BY area_clinica, nombre_estudio');

    res.json({ paciente: pac[0], ordenes, catalogo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/cliente/agendar', estaAutenticado, async (req, res) => {
  try {
    const { estudios_ids, fecha_cita, hora_cita, razon_medica, pagar_ahora, metodo_pago } = req.body;
    if (!estudios_ids || estudios_ids.length === 0) {
      return res.status(400).json({ error: 'Selecciona al menos un estudio clínico.' });
    }

    const [pac] = await pool.query(
      'SELECT id_paciente FROM pacientes WHERE id_usuario = ? OR LOWER(correo) = LOWER(?)',
      [req.session.usuario.id, req.session.usuario.correo]
    );
    const idPaciente = pac[0].id_paciente;

    for (const idEstudio of estudios_ids) {
      const [est] = await pool.query('SELECT precio, tiempo_entrega_horas FROM catalogo_estudios WHERE id_estudio = ?', [idEstudio]);
      if (est.length === 0) continue;

      const fechaHoraCita = `${fecha_cita} ${hora_cita}:00`;
      await pool.query(`
        INSERT INTO ordenes_estudios 
        (id_paciente, id_estudio, fecha_cita, hora_cita, razon_medica, estado, fecha_estimada_entrega, total_pagar, estado_pago, metodo_pago)
        VALUES (?, ?, ?, ?, ?, 'Agendada', DATE_ADD(?, INTERVAL ? HOUR), ?, ?, ?)
      `, [
        idPaciente,
        idEstudio,
        fecha_cita,
        hora_cita,
        razon_medica || 'Solicitud directa en portal',
        fechaHoraCita,
        est[0].tiempo_entrega_horas,
        est[0].precio,
        pagar_ahora ? 'Pagado' : 'Pendiente',
        pagar_ahora ? (metodo_pago || 'Tarjeta en línea') : null
      ]);
    }

    res.json({ ok: true, mensaje: '¡Cita agendada y estudios registrados correctamente!' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/cliente/pagar', estaAutenticado, async (req, res) => {
  try {
    const { ordenes_ids, metodo_pago } = req.body;
    if (!ordenes_ids || ordenes_ids.length === 0) {
      return res.status(400).json({ error: 'No hay estudios pendientes seleccionados.' });
    }
    await pool.query(
      `UPDATE ordenes_estudios SET estado_pago = 'Pagado', metodo_pago = ? WHERE id_orden IN (?)`,
      [metodo_pago || 'Tarjeta Débito/Crédito', ordenes_ids]
    );
    res.json({ ok: true, mensaje: '¡Pago procesado con éxito! Tus estudios están cubiertos.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/estudios/descargar/:id', estaAutenticado, async (req, res) => {
  const [rows] = await pool.query(`
    SELECT o.*, p.nombre_completo, p.correo, p.tipo_sangre, p.fecha_nacimiento,
           c.nombre_estudio, c.area_clinica, u.nombre AS laboratorista
    FROM ordenes_estudios o
    JOIN pacientes p ON o.id_paciente = p.id_paciente
    JOIN catalogo_estudios c ON o.id_estudio = c.id_estudio
    LEFT JOIN usuarios u ON o.id_laboratorista = u.id_usuario
    WHERE o.id_orden = ?
  `, [req.params.id]);

  if (rows.length === 0) return res.status(404).send('Estudio no encontrado.');
  const e = rows[0];
  if (e.estado !== 'Listo') {
    return res.status(400).send('El resultado aún no está listo. Fecha estimada: ' + new Date(e.fecha_estimada_entrega).toLocaleString());
  }

  const htmlReporte = `<!DOCTYPE html>
  <html lang="es"><head><meta charset="UTF-8"><title>Resultado_${e.id_orden}_BioNexus</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 40px; color: #2c221e; }
    .header { border-bottom: 3px solid #5c4033; padding-bottom: 15px; display: flex; justify-content: space-between; }
    .box { background: #faf7f2; border: 1px solid #d6c7b2; padding: 16px; border-radius: 8px; margin: 18px 0; }
    h1 { color: #3e2723; margin: 0; }
    .firma { margin-top: 50px; border-top: 1px solid #5c4033; width: 280px; text-align: center; padding-top: 8px; }
  </style></head>
  <body onload="window.print()">
    <div class="header">
      <div><h1>BioNexus</h1><small>Laboratorio Clínico y Diagnóstico Biomédico</small></div>
      <div><strong>Folio Orden:</strong> #BNX-${e.id_orden}<br><strong>Fecha Toma:</strong> ${e.fecha_toma ? new Date(e.fecha_toma).toLocaleString() : e.fecha_cita}</div>
    </div>
    <div class="box">
      <strong>Paciente:</strong> ${e.nombre_completo} &nbsp;|&nbsp; <strong>Tipo Sangre:</strong> ${e.tipo_sangre || 'N/E'}<br>
      <strong>Estudio Realizado:</strong> ${e.nombre_estudio} (${e.area_clinica})<br>
      <strong>Razón Médica:</strong> ${e.razon_medica}
    </div>
    <h3>Resultados Analíticos</h3>
    <div class="box" style="white-space: pre-line; font-size: 1.05rem;">${e.resultado_texto || 'Sin observaciones adicionales.'}</div>
    <p><strong>Observaciones Clínicas:</strong> ${e.observaciones || 'Valores validados por control de calidad interno.'}</p>
    <div class="firma">Validado por: ${e.laboratorista || 'Personal Autorizado BioNexus'}<br><small>Cédula Profesional / Control de Calidad</small></div>
  </body></html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(htmlReporte);
});

// ================= MÓDULO LABORATORISTA (PACIENTES Y RESULTADOS) =================
app.get('/api/lab/datos', estaAutenticado, soloPersonalLab, async (req, res) => {
  const [pacientes] = await pool.query('SELECT * FROM pacientes ORDER BY id_paciente DESC');
  const [catalogo] = await pool.query('SELECT * FROM catalogo_estudios ORDER BY nombre_estudio');
  const [ordenes] = await pool.query(`
    SELECT o.*, p.nombre_completo AS paciente, p.correo AS correo_paciente, p.telefono,
           c.nombre_estudio, c.area_clinica, u.nombre AS laboratorista
    FROM ordenes_estudios o
    JOIN pacientes p ON o.id_paciente = p.id_paciente
    JOIN catalogo_estudios c ON o.id_estudio = c.id_estudio
    LEFT JOIN usuarios u ON o.id_laboratorista = u.id_usuario
    ORDER BY o.creado_en DESC
  `);
  // Consulta utilizando la VIEW de MySQL
  const [resumenVista] = await pool.query('SELECT * FROM vista_resumen_clinico ORDER BY id_orden DESC');
  res.json({ pacientes, catalogo, ordenes, resumenVista });
});

app.post('/api/lab/pacientes', estaAutenticado, soloPersonalLab, async (req, res) => {
  try {
    const { nombre_completo, correo, telefono, fecha_nacimiento, tipo_sangre, alergias, password } = req.body;
    const hash = await bcrypt.hash(password || 'paciente123', 10);

    let idUsuario = null;
    const [existe] = await pool.query('SELECT id_usuario FROM usuarios WHERE LOWER(correo) = LOWER(?)', [correo.trim()]);
    if (existe.length === 0) {
      const [insUser] = await pool.query(
        'INSERT INTO usuarios (nombre, correo, password, rol, telefono) VALUES (?, ?, ?, "cliente", ?)',
        [nombre_completo.trim(), correo.trim(), hash, telefono || '']
      );
      idUsuario = insUser.insertId;
    } else {
      idUsuario = existe[0].id_usuario;
    }

    await pool.query(
      'INSERT INTO pacientes (id_usuario, nombre_completo, correo, telefono, fecha_nacimiento, tipo_sangre, alergias) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [idUsuario, nombre_completo.trim(), correo.trim(), telefono, fecha_nacimiento || null, tipo_sangre || 'O+', alergias || 'Ninguna']
    );

    res.json({ ok: true, mensaje: `Cliente/Paciente ${nombre_completo} registrado. Puede acceder con correo ${correo}.` });
  } catch (err) {
    res.status(400).json({ error: 'Error registrando paciente: ' + err.message });
  }
});

app.post('/api/lab/registrar-resultado', estaAutenticado, soloPersonalLab, async (req, res) => {
  try {
    const { id_orden, id_paciente, id_estudio, fecha_toma, hora_toma, razon_medica, resultado_texto, observaciones, estado_pago } = req.body;
    const fechaHoraCompleta = `${fecha_toma} ${hora_toma}:00`;

    if (id_orden) {
      await pool.query(`
        UPDATE ordenes_estudios
        SET id_laboratorista = ?, fecha_toma = ?, razon_medica = ?, resultado_texto = ?,
            observaciones = ?, estado = 'Listo', estado_pago = COALESCE(?, estado_pago)
        WHERE id_orden = ?
      `, [req.session.usuario.id, fechaHoraCompleta, razon_medica, resultado_texto, observaciones, estado_pago || null, id_orden]);
      return res.json({ ok: true, mensaje: `Resultados guardados y publicados para la orden #${id_orden}.` });
    }

    const [est] = await pool.query('SELECT precio FROM catalogo_estudios WHERE id_estudio = ?', [id_estudio]);
    await pool.query(`
      INSERT INTO ordenes_estudios
      (id_paciente, id_estudio, id_laboratorista, fecha_cita, hora_cita, fecha_toma, razon_medica, estado, fecha_estimada_entrega, resultado_texto, observaciones, total_pagar, estado_pago)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Listo', ?, ?, ?, ?, ?)
    `, [
      id_paciente,
      id_estudio,
      req.session.usuario.id,
      fecha_toma,
      hora_toma,
      fechaHoraCompleta,
      razon_medica,
      fechaHoraCompleta,
      resultado_texto,
      observaciones,
      est[0]?.precio || 0,
      estado_pago || 'Pagado'
    ]);

    res.json({ ok: true, mensaje: 'Prueba clínica y resultados registrados correctamente.' });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ================= MÓDULO EQUIPOS Y MANTENIMIENTOS =================
app.get('/api/equipos', estaAutenticado, soloPersonalLab, async (req, res) => {
  const [equipos] = await pool.query('SELECT * FROM equipos_clinicos ORDER BY sucursal, nombre_equipo');
  const [historial] = await pool.query(`
    SELECT m.*, e.nombre_equipo, e.marca, e.modelo, e.num_serie, e.sucursal, u.nombre AS registrado_por
    FROM mantenimientos m
    JOIN equipos_clinicos e ON m.id_equipo = e.id_equipo
    JOIN usuarios u ON m.id_usuario = u.id_usuario
    ORDER BY m.fecha_servicio DESC
  `);
  res.json({ equipos, historial });
});

app.post('/api/equipos', estaAutenticado, soloAdmin, async (req, res) => {
  try {
    const { nombre_equipo, marca, modelo, num_serie, sucursal, estado, ultimo_mant, proximo_mant } = req.body;
    await pool.query(
      'INSERT INTO equipos_clinicos (nombre_equipo, marca, modelo, num_serie, sucursal, estado, ultimo_mant, proximo_mant) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [nombre_equipo, marca, modelo, num_serie, sucursal, estado || 'Disponible', ultimo_mant || null, proximo_mant]
    );
    res.json({ ok: true, mensaje: `Equipo ${nombre_equipo} (${num_serie}) registrado.` });
  } catch (err) {
    res.status(400).json({ error: 'Error al registrar equipo: ' + err.message });
  }
});

app.post('/api/mantenimientos', estaAutenticado, soloAdmin, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const { id_equipo, tipo_mant, descripcion, tecnico_responsable, fecha_servicio, proximo_mant, nuevo_estado } = req.body;
    const folio = `CERT-MNT-${Date.now().toString().slice(-6)}`;

    await conn.query(
      'INSERT INTO mantenimientos (id_equipo, id_usuario, tipo_mant, descripcion, tecnico_responsable, fecha_servicio, proximo_mant, folio_certificado) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id_equipo, req.session.usuario.id, tipo_mant, descripcion, tecnico_responsable, fecha_servicio, proximo_mant, folio]
    );

    await conn.query(
      'UPDATE equipos_clinicos SET estado = ?, ultimo_mant = ?, proximo_mant = ? WHERE id_equipo = ?',
      [nuevo_estado || 'Disponible', fecha_servicio, proximo_mant, id_equipo]
    );

    await conn.commit();
    res.json({ ok: true, mensaje: `Mantenimiento registrado y Certificado ${folio} generado.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
});

app.get('/api/equipos/certificado/:id', estaAutenticado, soloPersonalLab, async (req, res) => {
  const [eqRows] = await pool.query('SELECT * FROM equipos_clinicos WHERE id_equipo = ?', [req.params.id]);
  if (eqRows.length === 0) return res.status(404).send('Equipo no encontrado.');
  const eq = eqRows[0];

  const [mantRows] = await pool.query(
    'SELECT * FROM mantenimientos WHERE id_equipo = ? ORDER BY fecha_servicio DESC LIMIT 1',
    [eq.id_equipo]
  );
  const ult = mantRows[0];
  const alCorriente = eq.estado === 'Disponible' && new Date(eq.proximo_mant) >= new Date();

  const htmlCert = `<!DOCTYPE html>
  <html lang="es"><head><meta charset="UTF-8"><title>Certificado_Mantenimiento_${eq.num_serie}</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 45px; color: #2c221e; }
    .marco { border: 4px double #5c4033; padding: 35px; border-radius: 12px; }
    .titulo { text-align: center; border-bottom: 2px solid #d6c7b2; padding-bottom: 18px; margin-bottom: 22px; }
    .titulo h1 { color: #3e2723; margin-bottom: 4px; }
    .badge { display: inline-block; padding: 8px 18px; border-radius: 20px; font-weight: bold;
             background: ${alCorriente ? '#e8f5e9' : '#fbe9e7'}; color: ${alCorriente ? '#2e5a36' : '#8e2424'}; }
    table { width: 100%; border-collapse: collapse; margin: 20px 0; }
    td { padding: 10px; border: 1px solid #d6c7b2; }
    .label { background: #f3ece1; font-weight: bold; width: 35%; }
  </style></head>
  <body onload="window.print()">
    <div class="marco">
      <div class="titulo">
        <h1>BioNexus — Ingeniería Biomédica</h1>
        <h2>CERTIFICADO DE MANTENIMIENTO Y CALIBRACIÓN DE EQUIPO</h2>
        <p>Folio: <strong>${ult ? ult.folio_certificado : 'CERT-BASE-' + eq.id_equipo}</strong></p>
        <div class="badge">${alCorriente ? 'EQUIPO AL CORRIENTE Y APTO PARA USO CLÍNICO' : 'REQUIERE REVISIÓN / MANTENIMIENTO'}</div>
      </div>
      <table>
        <tr><td class="label">Equipo Biomédico:</td><td>${eq.nombre_equipo}</td></tr>
        <tr><td class="label">Marca y Modelo:</td><td>${eq.marca} — ${eq.modelo}</td></tr>
        <tr><td class="label">Número de Serie:</td><td><strong>${eq.num_serie}</strong></td></tr>
        <tr><td class="label">Sucursal Asignada:</td><td>${eq.sucursal}</td></tr>
        <tr><td class="label">Estado Operativo Actual:</td><td><strong>${eq.estado}</strong></td></tr>
        <tr><td class="label">Último Mantenimiento:</td><td>${eq.ultimo_mant ? new Date(eq.ultimo_mant).toLocaleDateString() : 'Inicial'} (${ult ? ult.tipo_mant : 'Preventivo'})</td></tr>
        <tr><td class="label">Próximo Mantenimiento Programado:</td><td><strong>${new Date(eq.proximo_mant).toLocaleDateString()}</strong></td></tr>
        <tr><td class="label">Descripción del Servicio:</td><td>${ult ? ult.descripcion : 'Verificación operativa inicial y calibración de fábrica.'}</td></tr>
        <tr><td class="label">Ingeniero / Técnico Responsable:</td><td>${ult ? ult.tecnico_responsable : 'Departamento de Ingeniería Biomédica'}</td></tr>
      </table>
      <p style="margin-top: 35px; font-size: 0.9rem; color: #5d4e46;">Documento oficial generado por el Sistema de Gestión Biomédica BioNexus para auditorías sanitarias y control de calidad.</p>
    </div>
  </body></html>`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(htmlCert);
});

// ================= MÓDULO ADMIN: PERSONAL, SUELDOS E HISTORIAL GLOBAL =================
app.get('/api/usuarios', estaAutenticado, soloAdmin, async (req, res) => {
  const [usuarios] = await pool.query('SELECT id_usuario, nombre, correo, rol, puesto, sueldo_mensual, sucursal, creado_en FROM usuarios ORDER BY id_usuario ASC');
  res.json(usuarios);
});

app.post('/api/usuarios', estaAutenticado, soloAdmin, async (req, res) => {
  try {
    const { nombre, correo, password, rol, puesto, sueldo_mensual, sucursal } = req.body;
    const hash = await bcrypt.hash(password, 10);
    await pool.query(
      'INSERT INTO usuarios (nombre, correo, password, rol, puesto, sueldo_mensual, sucursal) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [nombre.trim(), correo.trim(), hash, rol, puesto || 'Analista', sueldo_mensual || 0, sucursal || 'Sucursal Zona Río']
    );
    res.json({ ok: true, mensaje: 'Usuario registrado correctamente.' });
  } catch (err) {
    res.status(400).json({ error: 'Error MySQL: ' + err.message });
  }
});

app.put('/api/usuarios/:id/sueldo', estaAutenticado, soloAdmin, async (req, res) => {
  const { sueldo_mensual, puesto, sucursal } = req.body;
  await pool.query(
    'UPDATE usuarios SET sueldo_mensual = ?, puesto = ?, sucursal = ? WHERE id_usuario = ?',
    [sueldo_mensual, puesto, sucursal, req.params.id]
  );
  res.json({ ok: true, mensaje: 'Datos laborales y sueldo actualizados.' });
});

app.delete('/api/usuarios/:id', estaAutenticado, soloAdmin, async (req, res) => {
  if (parseInt(req.params.id) === req.session.usuario.id) {
    return res.status(400).json({ error: 'No puedes eliminar tu propio usuario activo.' });
  }
  await pool.query('DELETE FROM usuarios WHERE id_usuario = ?', [req.params.id]);
  res.json({ ok: true, mensaje: 'Usuario eliminado.' });
});

// ================= DASHBOARD Y LOTES DE REACTIVOS =================
app.get('/api/dashboard', estaAutenticado, soloPersonalLab, async (req, res) => {
  try {
    const [areas] = await pool.query(`
      SELECT r.area_clinica, COUNT(l.id_lote) AS total_lotes, IFNULL(SUM(l.pruebas_disponibles), 0) AS stock_total
      FROM reactivos r
      LEFT JOIN lotes_reactivos l ON r.id_reactivo = l.id_reactivo
      GROUP BY r.area_clinica
    `);

    const [alertas] = await pool.query(`
      SELECT l.codigo_lote, r.nombre_prueba, l.pruebas_disponibles, l.fecha_caducidad,
             DATEDIFF(l.fecha_caducidad, CURDATE()) AS dias_restantes
      FROM lotes_reactivos l
      JOIN reactivos r ON l.id_reactivo = r.id_reactivo
      WHERE DATEDIFF(l.fecha_caducidad, CURDATE()) <= 30
      ORDER BY dias_restantes ASC
    `);

    const [altoConsumo] = await pool.query(`
      SELECT l.codigo_lote, r.nombre_prueba, l.pruebas_disponibles
      FROM lotes_reactivos l
      JOIN reactivos r ON l.id_reactivo = r.id_reactivo
      WHERE l.id_lote IN (
        SELECT id_lote FROM consumos_diarios
        WHERE cantidad_pruebas >= (SELECT IFNULL(AVG(cantidad_pruebas), 0) FROM consumos_diarios)
      )
    `);

    res.json({ areas, alertas, altoConsumo });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/lotes', estaAutenticado, soloPersonalLab, async (req, res) => {
  const [lotes] = await pool.query(`
    SELECT l.id_lote, l.id_reactivo, l.codigo_lote, l.pruebas_totales, l.pruebas_disponibles,
           l.fecha_caducidad, l.proveedor, l.nombre_archivo, r.nombre_prueba, r.area_clinica, r.temp_min, r.temp_max
    FROM lotes_reactivos l
    JOIN reactivos r ON l.id_reactivo = r.id_reactivo
    ORDER BY l.fecha_caducidad ASC
  `);
  const [reactivos] = await pool.query('SELECT * FROM reactivos');
  res.json({ lotes, reactivos });
});

app.post('/api/lotes', estaAutenticado, soloAdmin, async (req, res) => {
  try {
    const { id_reactivo, codigo_lote, pruebas_totales, fecha_caducidad, proveedor } = req.body;
    await pool.query(
      'INSERT INTO lotes_reactivos (id_reactivo, codigo_lote, pruebas_totales, pruebas_disponibles, fecha_caducidad, proveedor) VALUES (?, ?, ?, ?, ?, ?)',
      [id_reactivo, codigo_lote, pruebas_totales, pruebas_totales, fecha_caducidad, proveedor]
    );
    res.json({ ok: true, mensaje: `Lote ${codigo_lote} agregado correctamente.` });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/lotes/:id', estaAutenticado, soloAdmin, async (req, res) => {
  await pool.query('DELETE FROM lotes_reactivos WHERE id_lote = ?', [req.params.id]);
  res.json({ ok: true, mensaje: 'Lote eliminado del inventario.' });
});

app.post('/api/lotes/consumir', estaAutenticado, soloPersonalLab, async (req, res) => {
  const { id_lote, cantidad_pruebas } = req.body;
  const cantidad = parseInt(cantidad_pruebas, 10);
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    const [rows] = await conn.query('SELECT pruebas_disponibles, codigo_lote FROM lotes_reactivos WHERE id_lote = ? FOR UPDATE', [id_lote]);
    if (rows.length === 0) throw new Error('El lote seleccionado no existe.');
    if (rows[0].pruebas_disponibles < cantidad) {
      throw new Error(`Stock insuficiente. Solo quedan ${rows[0].pruebas_disponibles} pruebas en el lote ${rows[0].codigo_lote}.`);
    }

    await conn.query('UPDATE lotes_reactivos SET pruebas_disponibles = pruebas_disponibles - ? WHERE id_lote = ?', [cantidad, id_lote]);
    await conn.query('INSERT INTO consumos_diarios (id_lote, id_usuario, cantidad_pruebas) VALUES (?, ?, ?)', [id_lote, req.session.usuario.id, cantidad]);
    await conn.commit();
    res.json({ ok: true, mensaje: `Corrida registrada: se descontaron ${cantidad} pruebas de ${rows[0].codigo_lote}.` });
  } catch (err) {
    await conn.rollback();
    res.status(400).json({ error: err.message });
  } finally {
    conn.release();
  }
});

app.post('/api/lotes/subir-archivo/:id', estaAutenticado, soloAdmin, upload.single('archivo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Selecciona un archivo PDF o Excel.' });
  const binario = fs.readFileSync(req.file.path);
  await pool.query(
    'UPDATE lotes_reactivos SET nombre_archivo = ?, tipo_archivo = ?, archivo_blob = ? WHERE id_lote = ?',
    [req.file.originalname, req.file.mimetype, binario, req.params.id]
  );
  res.json({ ok: true, mensaje: `Archivo "${req.file.originalname}" guardado.` });
});

app.get('/api/lotes/descargar/:id', estaAutenticado, soloPersonalLab, async (req, res) => {
  const [rows] = await pool.query('SELECT nombre_archivo, tipo_archivo, archivo_blob FROM lotes_reactivos WHERE id_lote = ?', [req.params.id]);
  if (rows.length === 0 || !rows[0].archivo_blob) return res.status(404).send('Sin archivo adjunto.');
  res.setHeader('Content-Disposition', `attachment; filename="${rows[0].nombre_archivo}"`);
  res.setHeader('Content-Type', rows[0].tipo_archivo);
  res.send(rows[0].archivo_blob);
});

app.get('/api/lotes/exportar-excel', estaAutenticado, soloPersonalLab, async (req, res) => {
  const [datos] = await pool.query(`
    SELECT l.codigo_lote AS Codigo_Lote, r.nombre_prueba AS Reactivo, r.area_clinica AS Area,
           l.proveedor AS Proveedor, l.pruebas_disponibles AS Pruebas_Disponibles,
           DATE_FORMAT(l.fecha_caducidad, '%Y-%m-%d') AS Fecha_Caducidad
    FROM lotes_reactivos l
    JOIN reactivos r ON l.id_reactivo = r.id_reactivo
  `);
  const libro = xlsx.utils.book_new();
  const hoja = xlsx.utils.json_to_sheet(datos);
  xlsx.utils.book_append_sheet(libro, hoja, 'Inventario_BioNexus');
  const buffer = xlsx.write(libro, { type: 'buffer', bookType: 'xlsx' });

  res.setHeader('Content-Disposition', 'attachment; filename="Inventario_BioNexus.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

app.post('/api/lotes/importar-excel', estaAutenticado, soloAdmin, upload.single('archivo_excel'), async (req, res) => {
  try {
    const workbook = xlsx.readFile(req.file.path);
    const hoja = workbook.Sheets[workbook.SheetNames[0]];
    const registros = xlsx.utils.sheet_to_json(hoja);
    for (const item of registros) {
      await pool.query(
        'INSERT INTO lotes_reactivos (id_reactivo, codigo_lote, pruebas_totales, pruebas_disponibles, fecha_caducidad, proveedor) VALUES (?, ?, ?, ?, ?, ?)',
        [item.id_reactivo || 1, item.codigo_lote, item.pruebas_totales, item.pruebas_totales, item.fecha_caducidad, item.proveedor || 'Importado Excel']
      );
    }
    res.json({ ok: true, mensaje: `Se importaron ${registros.length} lotes desde Excel.` });
  } catch (err) {
    res.status(400).json({ error: 'Error leyendo el Excel.' });
  }
});

app.listen(process.env.PORT || 3000, () => {
  console.log(`Servidor BioNexus corriendo en http://localhost:${process.env.PORT || 3000}`);
});