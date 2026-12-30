// Migraciones de la base de datos. Se aplican solas al primer pedido después de cada deploy.
// Para cambiar el esquema: agrega una migración NUEVA al final (nunca edites una ya aplicada).

// Migración 34: pedidos en Confirmado de los últimos 7 días cuyo último cambio de estado fue el «Sí» de la clienta y sin ✅ LIMA/PROVINCIA
const M34 = `o.status = 'confirmado'
  AND o.created_at > (CAST(strftime('%s','now') AS INTEGER) - 7 * 86400) * 1000
  AND (SELECT e.detail FROM order_events e WHERE e.order_id = o.id AND e.kind = 'estado' ORDER BY e.id DESC LIMIT 1) LIKE '%La clienta confirmó por WhatsApp%'
  AND NOT EXISTS (SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = o.chat_id AND l.name IN ('✅ LIMA', '✅ PROVINCIA'))`;

// 23 dic: el aviso «Llegó a la agencia» pide escribir antes de ir. El texto por defecto está en automations.js; los textos propios de las
// tiendas de Jordan y su grupo reciben la misma nota (los escritos por alumnos no se tocan). Las plantillas ya aprobadas quedan como
// «anterior» y renovarPlantillas pide la nueva.
export const AVISO_ANTES_DE_IR = [
  `UPDATE automations SET text = text || char(10) || char(10) || '⏰ *Escríbenos con tiempo antes de ir a la agencia*, así te pasamos tu clave sin apuros y recoges tu pedido sin inconvenientes 💕'
    WHERE key = 'en_agencia' AND text IS NOT NULL AND text NOT LIKE '%antes de ir%'
      AND store_id IN (SELECT s.id FROM stores s JOIN companies c ON c.id = s.company_id WHERE c.plan_status = 'free' AND s.ia_ajena = 0)`,
  `UPDATE automations SET tpl_prev = CASE WHEN tpl_status = 'APPROVED' THEN json_object('name', tpl_name, 'vars', json(COALESCE(tpl_vars, '[]'))) ELSE tpl_prev END,
      tpl_name = NULL, tpl_vars = NULL, tpl_reason = NULL, tpl_status = 'RENOVAR'
    WHERE key = 'en_agencia' AND on_ = 1 AND tpl_name IS NOT NULL AND (text IS NULL OR text LIKE '%antes de ir%')`,
];

export const MIGRATIONS = [
  {
    id: 1,
    name: 'inicial',
    sql: [
      `CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        pass_hash TEXT NOT NULL,
        pass_salt TEXT NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        disabled INTEGER NOT NULL DEFAULT 0,
        failed_logins INTEGER NOT NULL DEFAULT 0,
        locked_until INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE password_resets (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_by INTEGER,
        expires_at INTEGER NOT NULL,
        used_at INTEGER
      )`,
      `CREATE TABLE companies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      // role: dueno | asesora | despacho | despacho_prov
      `CREATE TABLE memberships (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        all_stores INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, company_id)
      )`,
      `CREATE TABLE member_stores (
        user_id INTEGER NOT NULL,
        store_id INTEGER NOT NULL,
        PRIMARY KEY (user_id, store_id)
      )`,
      `CREATE TABLE stores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#7A1F35',
        phone_display TEXT,
        phone_number_id TEXT UNIQUE,
        waba_id TEXT,
        token_secret TEXT NOT NULL DEFAULT 'WA_TOKEN',
        verified_name TEXT,
        status TEXT NOT NULL DEFAULT 'pendiente',
        connect_error TEXT,
        read_receipts INTEGER NOT NULL DEFAULT 1,
        rev INTEGER NOT NULL DEFAULT 0,
        last_webhook_at INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        user_agent TEXT
      )`,
      `CREATE TABLE invites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        token_hash TEXT NOT NULL UNIQUE,
        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        email TEXT NOT NULL COLLATE NOCASE,
        role TEXT NOT NULL,
        all_stores INTEGER NOT NULL DEFAULT 1,
        store_ids TEXT,
        created_by INTEGER,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      )`,
      // handler: asesora | bot | ia | cerrado (bot e IA llegan en las fases 2 y 3)
      `CREATE TABLE chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        wa_id TEXT NOT NULL,
        name TEXT,
        profile_name TEXT,
        handler TEXT NOT NULL DEFAULT 'asesora',
        unread INTEGER NOT NULL DEFAULT 0,
        last_msg_at INTEGER,
        last_preview TEXT,
        last_dir TEXT,
        last_inbound_at INTEGER,
        ad_id TEXT,
        ad_headline TEXT,
        ad_source_url TEXT,
        ctwa_clid TEXT,
        referral_at INTEGER,
        referral_json TEXT,
        first_reply_at INTEGER,
        notes TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (store_id, wa_id)
      )`,
      `CREATE INDEX chats_store_last ON chats (store_id, last_msg_at DESC)`,
      `CREATE INDEX chats_store_updated ON chats (store_id, updated_at)`,
      `CREATE INDEX chats_store_unread ON chats (store_id) WHERE unread > 0`,
      // sender: cli | ase | bot | ia | sys | cel (enviado desde la app del celular)
      `CREATE TABLE messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        store_id INTEGER NOT NULL,
        wamid TEXT UNIQUE,
        direction TEXT NOT NULL,
        sender TEXT NOT NULL,
        user_id INTEGER,
        type TEXT NOT NULL,
        body TEXT,
        media_id TEXT,
        media_key TEXT,
        media_mime TEXT,
        media_name TEXT,
        media_size INTEGER,
        media_status TEXT,
        status TEXT,
        error TEXT,
        context_wamid TEXT,
        extra TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX messages_chat ON messages (chat_id, id)`,
      `CREATE INDEX messages_chat_updated ON messages (chat_id, updated_at)`,
      `CREATE TABLE labels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        auto INTEGER NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        UNIQUE (store_id, name)
      )`,
      `CREATE TABLE chat_labels (
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
        user_id INTEGER,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, label_id)
      )`,
      `CREATE INDEX chat_labels_label ON chat_labels (label_id)`,
      // Avisos de Meta que no se pudieron asociar a una tienda (para revisar la conexión)
      `CREATE TABLE webhook_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        received_at INTEGER NOT NULL,
        kind TEXT NOT NULL,
        phone_number_id TEXT,
        detail TEXT
      )`,
    ],
  },
  {
    id: 2,
    name: 'bot_suyon_ai',
    sql: [
      // Estado del bot en cada chat
      `ALTER TABLE chats ADD COLUMN bot_flow_id INTEGER`,
      `ALTER TABLE chats ADD COLUMN bot_node TEXT`,
      // 0 = no espera · 1 = espera respuesta · 2 = la IA está por responder · 3 = espera un tiempo
      `ALTER TABLE chats ADD COLUMN bot_wait INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE chats ADD COLUMN bot_vars TEXT`,
      `ALTER TABLE chats ADD COLUMN bot_paused INTEGER NOT NULL DEFAULT 0`,
      // De qué bloque salió cada mensaje del bot (para los números por bloque)
      `ALTER TABLE messages ADD COLUMN bot_flow_id INTEGER`,
      `ALTER TABLE messages ADD COLUMN bot_node TEXT`,
      `ALTER TABLE messages ADD COLUMN replied INTEGER`,
      `CREATE INDEX messages_bot ON messages (bot_flow_id, bot_node) WHERE bot_flow_id IS NOT NULL`,
      `CREATE TABLE bot_flows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 0,
        graph TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      // Ajustes del bot y de la IA por tienda (aquí van los datos de pago, nunca en el código)
      `CREATE TABLE bot_settings (
        store_id INTEGER PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
        bot_on INTEGER NOT NULL DEFAULT 0,
        audience TEXT NOT NULL DEFAULT 'equipo',
        test_numbers TEXT,
        ia_model TEXT,
        ia_secret TEXT,
        ia_daily_cap REAL,
        ia_prompt TEXT,
        ia_knowledge TEXT,
        ia_delay_s INTEGER,
        ia_history INTEGER,
        ia_follow_min INTEGER,
        ia_follow_text TEXT,
        pay_yape TEXT,
        pay_titular TEXT,
        pay_bcp TEXT,
        pay_cci TEXT,
        updated_at INTEGER
      )`,
      `CREATE TABLE bot_assets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        name TEXT,
        mime TEXT NOT NULL,
        size INTEGER,
        r2_key TEXT NOT NULL,
        wa_media_id TEXT,
        wa_media_at INTEGER,
        created_at INTEGER NOT NULL,
        UNIQUE (store_id, key)
      )`,
      // Seguimientos y esperas programadas (los corre el cron de cada minuto)
      `CREATE TABLE bot_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL,
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        flow_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        seq_id TEXT,
        step INTEGER,
        node_id TEXT,
        cancel_on TEXT,
        run_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        done_at INTEGER,
        canceled_at INTEGER
      )`,
      `CREATE INDEX bot_jobs_due ON bot_jobs (run_at) WHERE done_at IS NULL AND canceled_at IS NULL`,
      `CREATE INDEX bot_jobs_chat ON bot_jobs (chat_id)`,
      `CREATE TABLE bot_counts (
        flow_id INTEGER NOT NULL,
        node_id TEXT NOT NULL,
        entered INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (flow_id, node_id)
      )`,
      // kind: error | ia | asesora | archivo | aviso
      `CREATE TABLE notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        chat_id INTEGER,
        title TEXT NOT NULL,
        body TEXT,
        created_at INTEGER NOT NULL,
        read_at INTEGER
      )`,
      `CREATE INDEX notifications_store ON notifications (store_id, id DESC)`,
      `CREATE TABLE ia_usage (
        store_id INTEGER NOT NULL,
        day TEXT NOT NULL,
        calls INTEGER NOT NULL DEFAULT 0,
        in_tokens INTEGER NOT NULL DEFAULT 0,
        out_tokens INTEGER NOT NULL DEFAULT 0,
        cost REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (store_id, day)
      )`,
    ],
  },
  {
    id: 3,
    name: 'llamadas',
    sql: [
      // Resultado de cada llamada a clientas con YAPE PENDIENTE o LIMA PENDIENTE
      // result: cerro | lo_piensa | no_contesto
      `CREATE TABLE calls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        label TEXT,
        result TEXT NOT NULL,
        user_id INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX calls_chat ON calls (chat_id, id)`,
    ],
  },
  {
    id: 4,
    name: 'simulador',
    sql: [
      // Chat de prueba del simulador del bot (no sale en la bandeja ni en los números)
      `ALTER TABLE chats ADD COLUMN sim INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: 5,
    name: 'ajustes generales por tienda',
    sql: [
      `ALTER TABLE stores ADD COLUMN timezone TEXT NOT NULL DEFAULT 'America/Lima'`,
      `ALTER TABLE stores ADD COLUMN country TEXT NOT NULL DEFAULT 'PE'`,
      `ALTER TABLE stores ADD COLUMN currency TEXT NOT NULL DEFAULT 'PEN'`,
      `ALTER TABLE stores ADD COLUMN language TEXT NOT NULL DEFAULT 'es'`,
      `ALTER TABLE stores ADD COLUMN hour12 INTEGER NOT NULL DEFAULT 1`,
    ],
  },
  {
    id: 6,
    name: 'entregas lima (corte y días)',
    sql: [
      `ALTER TABLE bot_settings ADD COLUMN corte_h INTEGER`,
      `ALTER TABLE bot_settings ADD COLUMN entrega_sab INTEGER`,
      `ALTER TABLE bot_settings ADD COLUMN entrega_dom INTEGER`,
      `ALTER TABLE bot_settings ADD COLUMN entrega_horario TEXT`,
    ],
  },
  {
    id: 7,
    name: 'pedidos, shopify y mensajes automáticos',
    sql: [
      `CREATE TABLE orders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        number INTEGER NOT NULL,
        chat_id INTEGER,
        source TEXT NOT NULL DEFAULT 'manual',
        ext_id TEXT,
        ext_name TEXT,
        checkout_token TEXT,
        modo TEXT NOT NULL DEFAULT 'lima',
        status TEXT NOT NULL,
        nombre TEXT, celular TEXT, dni TEXT, distrito TEXT, direccion TEXT, referencia TEXT, ciudad TEXT, sede TEXT,
        items TEXT,
        unidades INTEGER NOT NULL DEFAULT 0,
        total REAL NOT NULL DEFAULT 0,
        adelanto REAL NOT NULL DEFAULT 0,
        notas TEXT,
        ad_id TEXT,
        entrega TEXT,
        created_by INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        status_at INTEGER NOT NULL,
        UNIQUE (store_id, number)
      )`,
      `CREATE INDEX orders_store_created ON orders (store_id, created_at)`,
      `CREATE INDEX orders_chat ON orders (chat_id)`,
      `CREATE UNIQUE INDEX orders_ext ON orders (store_id, source, ext_id) WHERE ext_id IS NOT NULL`,
      `CREATE TABLE order_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        detail TEXT,
        user_id INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX order_events_order ON order_events (order_id)`,
      `CREATE TABLE carts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        nombre TEXT, celular TEXT, total REAL, items TEXT, url TEXT,
        order_id INTEGER,
        sent_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (store_id, token)
      )`,
      `CREATE TABLE order_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL,
        order_id INTEGER,
        cart_id INTEGER,
        kind TEXT NOT NULL,
        run_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        done_at INTEGER,
        canceled_at INTEGER
      )`,
      `CREATE INDEX order_jobs_due ON order_jobs (run_at) WHERE done_at IS NULL AND canceled_at IS NULL`,
      `CREATE TABLE automations (
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        on_ INTEGER NOT NULL DEFAULT 0,
        text TEXT,
        delay_min INTEGER,
        tpl_name TEXT,
        tpl_status TEXT,
        tpl_vars TEXT,
        tpl_reason TEXT,
        updated_at INTEGER,
        PRIMARY KEY (store_id, key)
      )`,
      `ALTER TABLE stores ADD COLUMN order_cfg TEXT`,
      `ALTER TABLE stores ADD COLUMN shopify_key TEXT`,
      `ALTER TABLE stores ADD COLUMN shopify_secret TEXT`,
      `ALTER TABLE stores ADD COLUMN shopify_last_at INTEGER`,
    ],
  },
  {
    id: 8,
    name: 'cómo vende la tienda: mensajes o shopify',
    sql: [`ALTER TABLE stores ADD COLUMN canal TEXT NOT NULL DEFAULT 'mensajes'`],
  },
  {
    id: 9,
    name: 'notas de voz a texto y compra a Meta (CAPI)',
    sql: [
      `ALTER TABLE messages ADD COLUMN transcript TEXT`,
      `ALTER TABLE bot_settings ADD COLUMN voz_on INTEGER`,
      `ALTER TABLE stores ADD COLUMN capi_on INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE stores ADD COLUMN capi_dataset TEXT`,
      `ALTER TABLE stores ADD COLUMN capi_last TEXT`,
      `ALTER TABLE orders ADD COLUMN capi_at INTEGER`,
    ],
  },
  {
    id: 10,
    name: 'conectar WhatsApp con un clic (token cifrado por tienda)',
    sql: [
      `ALTER TABLE stores ADD COLUMN token_enc TEXT`,
      `ALTER TABLE stores ADD COLUMN wa_pin_enc TEXT`,
      `ALTER TABLE stores ADD COLUMN connected_via TEXT`,
    ],
  },
  {
    id: 11,
    name: 'planes de alumnos: prueba gratis, suscripción y Panel Suyon',
    sql: [
      // free = sin cobro (empresas de Jordan) · trial = prueba gratis · active = pagado hasta paid_until · blocked = bloqueada a mano
      `ALTER TABLE companies ADD COLUMN plan_status TEXT NOT NULL DEFAULT 'free'`,
      `ALTER TABLE companies ADD COLUMN trial_ends_at INTEGER`,
      `ALTER TABLE companies ADD COLUMN paid_until INTEGER`,
      `ALTER TABLE companies ADD COLUMN owner_user_id INTEGER`,
      `ALTER TABLE companies ADD COLUMN contact_phone TEXT`,
      `ALTER TABLE companies ADD COLUMN created_via TEXT`,
      `ALTER TABLE companies ADD COLUMN plan_note TEXT`,
      `CREATE TABLE platform_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
      `CREATE TABLE payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        amount REAL NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        months INTEGER NOT NULL DEFAULT 1,
        method TEXT,
        note TEXT,
        paid_from INTEGER,
        paid_to INTEGER,
        created_by INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX payments_company ON payments (company_id, created_at)`,
    ],
  },
  {
    id: 12,
    name: 'demos agendadas desde la página pública',
    sql: [
      // status: nueva · confirmada · hecha · no_vino · cancelada
      `CREATE TABLE demos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        starts_at INTEGER NOT NULL,
        dur_min INTEGER NOT NULL DEFAULT 30,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        brand TEXT,
        sells TEXT,
        volume TEXT,
        note TEXT,
        status TEXT NOT NULL DEFAULT 'nueva',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX demos_start ON demos (starts_at)`,
      `CREATE INDEX demos_phone ON demos (phone, starts_at)`,
    ],
  },
  {
    id: 13,
    name: 'precios en soles: S/25 base, S/18 por número y por trabajadora (decisión de Jordan, 4 nov)',
    sql: [
      `UPDATE platform_settings SET value = json_set(value, '$.currency', 'PEN', '$.base', 25, '$.per_number', 18, '$.per_user', 18), updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE key = 'plan'`,
      `UPDATE payments SET currency = 'PEN'`,
    ],
  },
  {
    id: 14,
    name: 'trabajadora extra a S/10 al mes (decisión de Jordan, 4 nov)',
    sql: [`UPDATE platform_settings SET value = json_set(value, '$.per_user', 10), updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE key = 'plan'`],
  },
  {
    id: 15,
    name: 'agencias de Shalom guardadas (servicio externo) y guía en pedidos',
    sql: [
      `CREATE TABLE shalom_agencies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ext_id TEXT,
        dep TEXT, prov TEXT, dist TEXT,
        name TEXT NOT NULL,
        address TEXT,
        search TEXT NOT NULL,
        raw TEXT,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX shalom_agencies_search ON shalom_agencies (search)`,
      `ALTER TABLE orders ADD COLUMN guia TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_codigo TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_estado TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_at INTEGER`,
    ],
  },
  {
    id: 16,
    name: 'agencias que el bot le ofreció a la clienta (para reconocer cuál tocó)',
    sql: [`ALTER TABLE chats ADD COLUMN bot_ag TEXT`],
  },
  {
    id: 17,
    name: 'envíos a provincia: courier, QR, fecha de la guía, seguimientos, no quiere recoger, remitente',
    sql: [
      `ALTER TABLE orders ADD COLUMN courier TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_qr TEXT`,
      `ALTER TABLE orders ADD COLUMN enviado_at INTEGER`,
      `ALTER TABLE orders ADD COLUMN seg TEXT`,
      `ALTER TABLE orders ADD COLUMN no_quiere INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE orders ADD COLUMN rem TEXT`,
      `CREATE INDEX orders_store_modo ON orders (store_id, modo, status)`,
    ],
  },
  {
    id: 18,
    name: 'corregir ortografía de los mensajes del equipo (por tienda, encendido)',
    sql: [`ALTER TABLE stores ADD COLUMN autocorrect INTEGER NOT NULL DEFAULT 1`],
  },
  {
    id: 19,
    name: 'gasto de IA por proveedor y día (para el saldo de Claude / OpenAI)',
    sql: [`CREATE TABLE ia_spend (provider TEXT NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, PRIMARY KEY (provider, day))`],
  },
  {
    id: 20,
    name: 'qué vende la tienda (ropa / sin variantes) y asistente de inicio',
    sql: [
      `ALTER TABLE stores ADD COLUMN rubro TEXT NOT NULL DEFAULT 'ropa'`,
      `ALTER TABLE stores ADD COLUMN setup INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE stores ADD COLUMN asistente TEXT`,
    ],
  },
  {
    id: 21,
    name: 'cuándo vence el permiso de Meta de la tienda (Conectar con un clic)',
    sql: [`ALTER TABLE stores ADD COLUMN token_exp INTEGER`],
  },
  {
    id: 22,
    name: 'billetera de IA por empresa (saldo en soles) y verificación de correo',
    sql: [
      `ALTER TABLE companies ADD COLUMN ia_saldo REAL NOT NULL DEFAULT 0`,
      `ALTER TABLE companies ADD COLUMN ia_gastado REAL NOT NULL DEFAULT 0`,
      `CREATE TABLE ia_recargas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        amount REAL NOT NULL,
        method TEXT,
        note TEXT,
        created_by INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX ia_recargas_co ON ia_recargas (company_id, created_at)`,
      `ALTER TABLE users ADD COLUMN email_ok INTEGER NOT NULL DEFAULT 1`,
      `ALTER TABLE users ADD COLUMN email_code TEXT`,
      `ALTER TABLE users ADD COLUMN email_code_at INTEGER`,
      `ALTER TABLE users ADD COLUMN email_tries INTEGER NOT NULL DEFAULT 0`,
    ],
  },
  {
    id: 23,
    name: 'una sola respuesta de la IA a la vez por chat (candado) y último mensaje que ya leyó',
    sql: [
      `ALTER TABLE chats ADD COLUMN bot_lock INTEGER`,
      `ALTER TABLE chats ADD COLUMN bot_seen INTEGER`,
    ],
  },
  {
    id: 24,
    name: 'índices para que la bandeja, los reportes y el embudo carguen rápido',
    sql: [
      `CREATE INDEX IF NOT EXISTS chats_store_recent ON chats (store_id, COALESCE(last_msg_at, created_at) DESC)`,
      `CREATE INDEX IF NOT EXISTS chats_store_created ON chats (store_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS messages_store_created ON messages (store_id, created_at)`,
      `CREATE INDEX IF NOT EXISTS notifications_unread ON notifications (store_id) WHERE read_at IS NULL`,
    ],
  },
  {
    id: 25,
    name: 'respuestas rápidas, stickers guardados y fotos de las plantillas',
    sql: [
      `CREATE TABLE quick_replies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        atajo TEXT NOT NULL,
        texto TEXT,
        media TEXT NOT NULL DEFAULT '[]',
        sort INTEGER NOT NULL DEFAULT 0,
        uses INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX quick_replies_store ON quick_replies (store_id, sort, id)`,
      `CREATE TABLE stickers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        media_key TEXT NOT NULL,
        mime TEXT NOT NULL DEFAULT 'image/webp',
        size INTEGER,
        animated INTEGER NOT NULL DEFAULT 0,
        uses INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX stickers_store ON stickers (store_id, id)`,
      `CREATE TABLE wa_templates (
        store_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        media_key TEXT,
        media_mime TEXT,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (store_id, name)
      )`,
    ],
  },
  {
    id: 26,
    name: 'índice para el rastreo de guías (no recorrer todos los pedidos)',
    sql: [
      `CREATE INDEX IF NOT EXISTS orders_track ON orders (guia_at) WHERE guia IS NOT NULL AND guia_codigo IS NOT NULL AND modo = 'agencia' AND status IN ('validado', 'enviado', 'en_camino', 'en_agencia')`,
    ],
  },
  {
    id: 27,
    name: 'seguimiento de la IA según el paso (talla, colores, distrito, datos, adelanto)',
    sql: [`ALTER TABLE bot_settings ADD COLUMN ia_follow_auto INTEGER`],
  },
  {
    id: 28,
    name: 'validación de pagos: marcas por captura y pagos que llegan de la app del celular',
    sql: [
      `CREATE TABLE pago_marks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL,
        chat_id INTEGER NOT NULL,
        msg_id INTEGER NOT NULL DEFAULT 0,
        order_id INTEGER,
        estado TEXT NOT NULL,
        monto REAL,
        nota TEXT,
        pago_id INTEGER,
        user_id INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX pago_marks_chat ON pago_marks (chat_id, msg_id)`,
      `CREATE INDEX pago_marks_store ON pago_marks (store_id, created_at)`,
      `CREATE TABLE pagos_in (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL,
        monto REAL,
        nombre TEXT,
        texto TEXT,
        app TEXT,
        chat_id INTEGER,
        order_id INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX pagos_in_store ON pagos_in (store_id, created_at)`,
      `ALTER TABLE stores ADD COLUMN pagos_key TEXT`,
      `ALTER TABLE stores ADD COLUMN pagos_last_at INTEGER`,
    ],
  },
  {
    id: 29,
    name: 'chats listos para agendar (arriba hasta que se abren)',
    sql: [`ALTER TABLE chats ADD COLUMN listo_at INTEGER`, `ALTER TABLE chats ADD COLUMN pin_visto INTEGER`],
  },
  {
    id: 30,
    name: 'pedido de Jordan (10 nov): el número de Porte (941, tienda 1) pasa a vender por Shopify',
    sql: [`UPDATE stores SET canal = 'shopify' WHERE id = 1 AND name = 'Porte' AND phone_number_id = '1438552302669955'`],
  },
  {
    id: 31,
    name: 'etiqueta ATENDER PENDIENTE (preguntas en tiendas Shopify: la asesora llama, el bot no contesta)',
    sql: [`INSERT OR IGNORE INTO labels (store_id, name, color, auto, sort, created_at) SELECT id, 'ATENDER PENDIENTE', '--t-orange', 0, 8, CAST(strftime('%s', 'now') AS INTEGER) * 1000 FROM stores`],
  },
  {
    id: 32,
    name: 'plantilla anterior de cada aviso (se sigue usando mientras Meta revisa la nueva)',
    sql: ['ALTER TABLE automations ADD COLUMN tpl_prev TEXT'],
  },
  {
    id: 33,
    name: 'compra confirmada a los píxeles de Meta y TikTok (una vez por pedido)',
    sql: ['ALTER TABLE stores ADD COLUMN conv TEXT', 'ALTER TABLE stores ADD COLUMN conv_last TEXT', 'ALTER TABLE orders ADD COLUMN conv_at INTEGER'],
  },
  {
    id: 34,
    name: 'el «Sí» de la clienta ya no agenda: pedidos confirmados solo por el Sí (sin ✅ LIMA/PROVINCIA) vuelven a Nuevo',
    sql: [
      `INSERT INTO order_events (order_id, kind, detail, user_id, created_at)
         SELECT o.id, 'estado', 'Confirmado → Nuevo · La clienta confirmó por WhatsApp (dijo Sí) · falta agendar con ✅ LIMA', NULL, CAST(strftime('%s','now') AS INTEGER) * 1000 FROM orders o WHERE ${M34}`,
      `UPDATE chats SET updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE id IN (SELECT o.chat_id FROM orders o WHERE ${M34})`,
      `UPDATE orders AS o SET status = 'nuevo', updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000 WHERE ${M34}`,
      `UPDATE stores SET rev = rev + 1`,
    ],
  },
  {
    id: 35,
    name: 'coexistencia: estado de la sincronización (contactos e historial) y contactos guardados en el celular',
    sql: [
      'ALTER TABLE stores ADD COLUMN coex_sync TEXT',
      `CREATE TABLE wa_contacts (
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        wa_id TEXT NOT NULL,
        name TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (store_id, wa_id)
      )`,
    ],
  },
  {
    id: 36,
    name: 'postventa: la IA responde dudas de clientas ya agendadas con el bot en pausa',
    sql: ['ALTER TABLE bot_settings ADD COLUMN postventa_on INTEGER'],
  },
  {
    id: 37,
    name: 'Orión Vestido (tienda 8): Negro y Rosado bebé agotados, Perla (blanco) disponible',
    sql: [
      `UPDATE bot_settings SET ia_prompt = REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(ia_prompt,
          'Acepta SOLO los 7 colores disponibles: Negro, Rojo, Rosado bebé, Azul noche, Celeste bebé, Marrón y Beige (hay los 7 en S, M y L).',
          'Acepta SOLO los colores disponibles: Rojo, Azul noche, Celeste bebé, Marrón, Beige y Perla (hay todos en S, M y L). Negro y Rosado bebé están AGOTADOS.'),
          'COLORES DISPONIBLES (nombres oficiales): Negro, Rojo, Rosado bebé, Azul noche, Celeste bebé, Marrón y Beige. Hay los 7 en S, M y L. Negro y Rojo son los más pedidos.',
          'COLORES DISPONIBLES (nombres oficiales): Rojo, Azul noche, Celeste bebé, Marrón, Beige y Perla (blanco). Hay todos en S, M y L. AGOTADOS por ahora: Negro y Rosado bebé. Rojo y Perla son los más pedidos.'),
          'dile que hay 7 colores (negro, rojo, rosado bebé, azul noche, celeste bebé, marrón y beige)',
          'dile que hay 6 colores (rojo, azul noche, celeste bebé, marrón, beige y perla; el negro y el rosado bebé se agotaron)'),
          'Blanco u otro color: no lo tenemos; ofrece el más parecido.',
          '"Blanco", "hueso" o "perla" = Perla (sí lo tenemos). Otro color: no lo tenemos; ofrece el más parecido.'),
          'Por ahora tenemos este vestido en 7 colores',
          'Por ahora tenemos este vestido en 6 colores')
        WHERE store_id = 8`,
      `UPDATE bot_settings SET ia_prompt = ia_prompt || char(10) || char(10) || '## COLORES AL DÍA (29 nov · esto manda sobre cualquier otra parte que hable de colores)
- DISPONIBLES: Rojo, Azul noche, Celeste bebé, Marrón, Beige y Perla (blanco). Hay todos en S, M y L.
- AGOTADOS por ahora: Negro y Rosado bebé (aunque salgan en la imagen de colores). Nunca los pongas en un pedido ni en un formulario.
- Si pide negro: «El negro se nos agotó por ahora 🙈 Te recomiendo el Azul noche o el Marrón, que también son súper elegantes 😍 ¿Cuál te gusta?».
- Si pide rosado: «El rosado bebé se nos agotó por ahora 🙈 Te recomiendo el Perla o el Celeste bebé, igual de lindos 😍 ¿Cuál te gusta?».
- Si elige por número de la imagen y ese número es el negro o el rosado, dile lo mismo y ofrécele los otros.
- «Blanco», «hueso», «perla», «marfil» = Perla (SÍ lo tenemos). «Crema», «nude», «camel» = Beige.
- Los más pedidos ahora: Rojo y Perla.'
        WHERE store_id = 8 AND ia_prompt IS NOT NULL AND ia_prompt NOT LIKE '%COLORES AL DÍA%'`,
      `UPDATE bot_flows SET graph = REPLACE(REPLACE(graph,
          'El Negro y el Rojo son los más pedidos', 'El Rojo y el Perla son los más pedidos'),
          '7 colores', '6 colores')
        WHERE store_id = 8`,
      `UPDATE stores SET order_cfg = json_set(COALESCE(order_cfg, '{}'), '$.colores',
          json_array('Rojo', 'Azul noche', 'Celeste bebé', 'Marrón', 'Beige', 'Perla', 'Negro', 'Rosado bebé')), rev = rev + 1
        WHERE id = 8 AND json_valid(COALESCE(order_cfg, '{}'))`,
    ],
  },
  {
    id: 38,
    name: 'agencias de Olva (tiendas y agentes, de su página pública)',
    sql: [
      `CREATE TABLE IF NOT EXISTS olva_agencies (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ext_id TEXT,
        dep TEXT, prov TEXT, dist TEXT,
        name TEXT NOT NULL,
        address TEXT,
        search TEXT NOT NULL,
        raw TEXT,
        updated_at INTEGER NOT NULL
      )`,
      `CREATE INDEX IF NOT EXISTS olva_agencies_search ON olva_agencies (search)`,
    ],
  },
  {
    id: 39,
    name: 'clave propia de Anthropic por empresa (alumnos pagan su IA)',
    sql: [
      `ALTER TABLE companies ADD COLUMN ia_key_enc TEXT`,
      `ALTER TABLE companies ADD COLUMN ia_key_hint TEXT`,
      `ALTER TABLE companies ADD COLUMN ia_key_at INTEGER`,
    ],
  },
  {
    id: 40,
    name: 'lista propia de archivos del bot por tienda',
    sql: [`ALTER TABLE stores ADD COLUMN archivos TEXT`],
  },
  {
    id: 41,
    name: 'Orión Vestido (tienda 8): fin de la liquidación del viernes 4 dic, todas vuelven a 79/119/149/189',
    sql: [
      `UPDATE stores SET order_cfg = json_set(order_cfg, '$.precios_tramos', json('[]')), rev = rev + 1
        WHERE id = 8 AND order_cfg IS NOT NULL AND json_valid(order_cfg)`,
      `UPDATE bot_settings SET ia_prompt = rtrim(substr(ia_prompt, 1, instr(ia_prompt, '## LIQUIDACIÓN (solo hoy viernes 4 dic') - 1), char(10) || char(13) || ' ')
        WHERE store_id = 8 AND instr(ia_prompt, '## LIQUIDACIÓN (solo hoy viernes 4 dic') > 0`,
    ],
  },
  {
    id: 42,
    name: 'Alumnos: botar / descartar empresas (se puede deshacer)',
    sql: [
      `ALTER TABLE companies ADD COLUMN descartada INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE companies ADD COLUMN prev_status TEXT`,
    ],
  },
  {
    id: 43,
    name: 'Compra a Meta se prende sola al conectar el número (capi_auto)',
    sql: [
      `ALTER TABLE stores ADD COLUMN capi_auto INTEGER NOT NULL DEFAULT 0`,
      `UPDATE stores SET capi_auto = 2 WHERE capi_on = 1`,
    ],
  },
  {
    id: 44,
    name: 'Gasto publicitario por día (Meta/TikTok) y costos para la ganancia',
    sql: [
      `CREATE TABLE IF NOT EXISTS ad_spend (
        store_id INTEGER NOT NULL, day TEXT NOT NULL, platform TEXT NOT NULL, producto TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL, moneda TEXT NOT NULL DEFAULT 'PEN', original REAL, user_id INTEGER, updated_at INTEGER NOT NULL,
        PRIMARY KEY (store_id, day, platform, producto))`,
      `ALTER TABLE stores ADD COLUMN ganancia_cfg TEXT`,
    ],
  },
  {
    id: 45,
    name: 'Gestión Shalom: la clienta mandó su captura o pidió su clave (🔑)',
    sql: [`ALTER TABLE chats ADD COLUMN clave_at INTEGER`],
  },
  {
    id: 46,
    name: 'Tiendas de otra persona (dueño de tienda): nunca usan la clave de IA de Jordan',
    sql: [
      `ALTER TABLE stores ADD COLUMN ia_ajena INTEGER NOT NULL DEFAULT 0`,
      `UPDATE stores SET ia_ajena = 1 WHERE id IN (SELECT store_id FROM bot_settings WHERE ia_secret IS NOT NULL AND ia_secret NOT IN ('ANTHROPIC_API_KEY', 'OPENAI_API_KEY'))`,
    ],
  },
  {
    id: 47,
    name: 'Seguridad: equipos con la cuenta abierta (último uso y lugar)',
    sql: [
      `ALTER TABLE sessions ADD COLUMN last_seen INTEGER`,
      `ALTER TABLE sessions ADD COLUMN place TEXT`,
      `CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id)`,
    ],
  },
  {
    id: 48,
    name: 'Foto de la guía por WhatsApp y pedir que escriba antes de que se cierre la ventana',
    sql: [
      `ALTER TABLE orders ADD COLUMN guia_foto TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_foto_at INTEGER`,
      `ALTER TABLE orders ADD COLUMN nudges INTEGER NOT NULL DEFAULT 0`,
      `ALTER TABLE chats ADD COLUMN nudge_at INTEGER`,
      `CREATE INDEX IF NOT EXISTS orders_espera_guia ON orders (status, created_at) WHERE modo = 'agencia' AND guia IS NULL`,
    ],
  },
  {
    id: 49,
    name: 'Shalom Pro por Shalom API: clave y cuenta conectada por empresa',
    sql: [
      `ALTER TABLE companies ADD COLUMN shp_key_enc TEXT`,
      `ALTER TABLE companies ADD COLUMN shp_key_hint TEXT`,
      `ALTER TABLE companies ADD COLUMN shp_instance TEXT`,
      `ALTER TABLE companies ADD COLUMN shp_user TEXT`,
      `ALTER TABLE companies ADD COLUMN shp_status TEXT`,
      `ALTER TABLE companies ADD COLUMN shp_at INTEGER`,
    ],
  },
  {
    id: 50,
    name: 'Crear guías en Shalom Pro: clave de recojo y ajustes',
    sql: [
      `ALTER TABLE orders ADD COLUMN clave TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_ose TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_creando INTEGER`,
      `ALTER TABLE companies ADD COLUMN shp_cfg TEXT`,
    ],
  },
  {
    id: 51,
    name: 'Productos guardados por tienda (caja fuerte del bot)',
    sql: [
      `CREATE TABLE bot_guardados (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        data TEXT NOT NULL,
        user_id INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE INDEX bot_guardados_store ON bot_guardados (store_id, created_at DESC)`,
    ],
  },
  {
    id: 52,
    name: 'Tiendas que la persona cuenta como suyas en «Todas mis tiendas» (elegidas a mano)',
    sql: [`ALTER TABLE users ADD COLUMN mis_tiendas TEXT`],
  },
  {
    id: 53,
    name: 'Clave de recojo ya entregada (no vuelve a salir «🔑 Pide su clave»)',
    sql: [
      `ALTER TABLE chats ADD COLUMN clave_dada_at INTEGER`,
      `UPDATE chats SET clave_dada_at = (SELECT MAX(m.created_at) FROM messages m WHERE m.chat_id = chats.id AND m.direction = 'out' AND m.sender IN ('ase', 'cel') AND LOWER(m.body) LIKE '%clave%')
       WHERE clave_at IS NOT NULL`,
    ],
  },
  {
    id: 54,
    name: 'Guía creada desde Control Total: el aviso «Guía enviada» espera a que Shalom reciba el paquete',
    sql: [`ALTER TABLE orders ADD COLUMN aviso_espera INTEGER`],
  },
  {
    id: 55,
    name: 'Rastreo de guías Olva (página pública de Olva)',
    sql: [`CREATE INDEX IF NOT EXISTS orders_track_olva ON orders (guia_at) WHERE guia IS NOT NULL AND courier = 'olva' AND modo = 'agencia' AND status IN ('validado', 'enviado', 'en_camino', 'en_agencia')`],
  },
  {
    id: 56,
    name: 'Guías por resolver: las que no se cruzaron solas quedan guardadas hasta resolverlas',
    sql: [
      `CREATE TABLE IF NOT EXISTS guias_pend (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        store_id INTEGER NOT NULL,
        user_id INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        foto_key TEXT,
        orden TEXT,
        guia TEXT,
        motivo TEXT,
        candidatos TEXT,
        estado TEXT NOT NULL DEFAULT 'pendiente',
        order_id INTEGER,
        order_store_id INTEGER,
        como TEXT,
        nota TEXT,
        resuelto_por INTEGER,
        resuelto_at INTEGER
      )`,
      `CREATE INDEX IF NOT EXISTS guias_pend_estado ON guias_pend (company_id, estado, created_at)`,
      `CREATE INDEX IF NOT EXISTS guias_pend_orden ON guias_pend (orden) WHERE estado = 'pendiente'`,
    ],
  },
  {
    id: 57,
    name: 'lima_solo_nombre',
    // 12 dic 2026 (Jordan): a las de Lima solo se les pide el nombre; provincia sigue con nombre y apellido
    sql: [
      `UPDATE bot_settings SET ia_prompt = REPLACE(ia_prompt, 'Nombre y apellido:' || char(10) || 'Celular:' || char(10) || 'Dirección:', 'Nombre:' || char(10) || 'Celular:' || char(10) || 'Dirección:') WHERE ia_prompt LIKE '%Nombre y apellido:%'`,
      `UPDATE bot_settings SET ia_prompt = REPLACE(ia_prompt, '➡️ Nombre: [nombre y apellido]' || char(10) || '➡️ CEL: [celular]' || char(10) || '➡️ Dirección:', '➡️ Nombre: [su nombre]' || char(10) || '➡️ CEL: [celular]' || char(10) || '➡️ Dirección:') WHERE ia_prompt LIKE '%[nombre y apellido]%'`,
      `UPDATE bot_settings SET ia_follow_text = REPLACE(ia_follow_text, 'Nombre y apellido:' || char(10) || 'Dirección:', 'Nombre:' || char(10) || 'Dirección:') WHERE ia_follow_text LIKE '%Nombre y apellido:%'`,
    ],
  },
  {
    id: 58,
    name: 'tienda10_short_jean',
    // 12 dic 2026 (Jordan): la tienda 10 vende un SHORT de jean stretch, no un jean largo (se confundía con sirena y pitillo)
    sql: (() => {
      const R = [
        ['Jean Stretch', 'Short Jean Stretch'], ['JEAN STRETCH', 'SHORT JEAN STRETCH'], ['jean stretch', 'short jean stretch'],
        [' jeans', ' shorts'], ['1 jean', '1 short'], ['cada jean', 'cada short'], ['tu jean', 'tu short'],
        ['un jean súper', 'un short jean súper'], ['Jean y precios', 'Short y precios'],
        ['"Deseo mi short jean stretch"', '"Deseo mi jean stretch","Deseo mi short jean"'],
      ];
      const rep = (col) => R.reduce((e, [a, b]) => `REPLACE(${e}, '${a}', '${b}')`, col);
      const aviso = `char(10) || char(10) || '## IMPORTANTE: ES UN SHORT' || char(10) || 'El producto es un SHORT de jean stretch (un short en material jean, súper stretch). Llámalo siempre "short jean" o "short", nunca "pantalón" ni solo "jean". Si pregunta si es pantalón o jean largo: "Es un short, preciosa 😊 de jean súper stretch" y retoma.'`;
      return [
        `UPDATE bot_settings SET ia_prompt = ${rep('ia_prompt')} || ${aviso}, ia_knowledge = ${rep('ia_knowledge')}, ia_follow_text = ${rep('ia_follow_text')} WHERE store_id = 10 AND ia_prompt LIKE '%Jean Stretch%'`,
        `UPDATE bot_flows SET name = ${rep('name')}, graph = ${rep('graph')} WHERE store_id = 10`,
        `UPDATE quick_replies SET texto = ${rep('texto')} WHERE store_id = 10 AND texto LIKE '%Jean Stretch%'`,
        `UPDATE stores SET name = 'Short Jean Stretch', order_cfg = REPLACE(order_cfg, '"Jean Stretch"', '"Short Jean Stretch"'), ganancia_cfg = REPLACE(ganancia_cfg, '"Jean Stretch"', '"Short Jean Stretch"'), rev = rev + 1 WHERE id = 10 AND name = 'Jean Stretch'`,
        `UPDATE orders SET items = REPLACE(items, '"Jean Stretch"', '"Short Jean Stretch"') WHERE store_id = 10 AND items LIKE '%"Jean Stretch"%'`,
      ];
    })(),
  },
  {
    id: 59,
    name: 'tienda10_a_angelo',
    // 13 dic 2026 (Jordan): la tienda 10 (967, Short Jean Stretch) pasa a la empresa de Angelo (suyonangelo@gmail.com,
    // dueño = administrador total). Jordan deja de verla: sale de sus «Mis tiendas». Igual que la tienda 4 el 10 dic.
    sql: [
      `UPDATE stores SET company_id = 2, rev = rev + 1 WHERE id = 10 AND company_id = 1
         AND EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.company_id = 2 AND m.role = 'dueno' AND lower(u.email) = 'suyonangelo@gmail.com')`,
      `DELETE FROM member_stores WHERE store_id = 10 AND (SELECT company_id FROM stores WHERE id = 10) = 2
         AND user_id NOT IN (SELECT user_id FROM memberships WHERE company_id = 2)`,
      `UPDATE users SET mis_tiendas = (SELECT json_group_array(value) FROM json_each(users.mis_tiendas) WHERE value != 10)
         WHERE mis_tiendas IS NOT NULL AND json_valid(mis_tiendas) AND EXISTS (SELECT 1 FROM json_each(users.mis_tiendas) WHERE value = 10)
         AND (SELECT company_id FROM stores WHERE id = 10) = 2`,
    ],
  },
  {
    id: 60,
    name: 'reintento_al_agendar_caida',
    // 13 dic 2026 (caída de WhatsApp desde las 11 p. m.): los mensajes de agendado que fallaron se vuelven a mandar
    // a las 9 a. m. del 14 dic, con el texto de esa hora («HOY»), si la clienta sigue con su ✅ y su ventana abierta.
    sql: [
      `INSERT INTO order_jobs (store_id, kind, run_at, created_at)
         SELECT m.store_id,
           'al_agendar:' || CASE WHEN EXISTS (SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = m.chat_id AND l.name LIKE '%PROVINCIA%' AND l.name LIKE '✅%') THEN 'provincia' ELSE 'lima' END || ':' || m.chat_id,
           1797256800000, MAX(m.created_at)
         FROM messages m
         WHERE m.direction = 'out' AND m.status = 'failed' AND m.created_at > 1797219000000
           AND json_extract(m.extra, '$.auto') = 'al_agendar'
           AND NOT EXISTS (SELECT 1 FROM messages m2 WHERE m2.chat_id = m.chat_id AND m2.direction = 'out' AND m2.id > m.id AND json_extract(m2.extra, '$.auto') = 'al_agendar' AND COALESCE(m2.status, '') != 'failed')
           AND NOT EXISTS (SELECT 1 FROM order_jobs j WHERE j.kind LIKE 'al_agendar:%:' || m.chat_id AND j.done_at IS NULL AND j.canceled_at IS NULL)
         GROUP BY m.store_id, m.chat_id`,
    ],
  },
  {
    id: 61,
    name: 'indices_order_jobs',
    // 14 dic 2026 (base sobrecargada): Provincia buscaba el día de recojo de CADA pedido recorriendo toda la tabla
    // order_jobs (~195 mil filas leídas por vez). Con estos índices lee solo las filas de ese pedido.
    sql: [
      `CREATE INDEX IF NOT EXISTS order_jobs_order ON order_jobs (order_id, kind)`,
      `CREATE INDEX IF NOT EXISTS order_jobs_store_kind ON order_jobs (store_id, kind, run_at)`,
    ],
  },
  {
    id: 62,
    name: 'despacho_qr',
    // 14 dic 2026: 📦 Despacho. Cada pedido agendado tiene un código QR propio (solo letras, sin enlace) para su
    // etiqueta, la hora en que se imprimió y qué pasó en el empaque (salió, falta stock, canceló, reprogramado).
    sql: [
      `ALTER TABLE orders ADD COLUMN qr TEXT`,
      `ALTER TABLE orders ADD COLUMN etiqueta_at INTEGER`,
      `ALTER TABLE orders ADD COLUMN desp TEXT`,
      `ALTER TABLE orders ADD COLUMN desp_at INTEGER`,
      `ALTER TABLE orders ADD COLUMN desp_by INTEGER`,
      `ALTER TABLE orders ADD COLUMN desp_nota TEXT`,
      `CREATE UNIQUE INDEX IF NOT EXISTS orders_qr ON orders (qr) WHERE qr IS NOT NULL`,
    ],
  },
  {
    id: 63,
    name: 'despacho_fotos',
    // 14 dic 2026: foto de referencia de cada producto (y opcional por color) para que la empaquetadora vea qué meter
    sql: [
      `CREATE TABLE IF NOT EXISTS desp_fotos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        store_id INTEGER NOT NULL,
        producto TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '',
        nombre TEXT,
        r2_key TEXT NOT NULL,
        mime TEXT,
        created_at INTEGER
      )`,
      `CREATE UNIQUE INDEX IF NOT EXISTS desp_fotos_k ON desp_fotos (store_id, producto, color)`,
    ],
  },
  {
    id: 64,
    name: 'guia_error',
    // 15 dic 2026: por qué no se pudo crear la guía en Shalom (tablero de empaque de provincia)
    sql: [
      `ALTER TABLE orders ADD COLUMN guia_error TEXT`,
      `ALTER TABLE orders ADD COLUMN guia_error_at INTEGER`,
      `CREATE INDEX IF NOT EXISTS orders_desp_at ON orders (desp_at) WHERE desp_at IS NOT NULL`,
      `CREATE INDEX IF NOT EXISTS orders_etiqueta_at ON orders (etiqueta_at) WHERE etiqueta_at IS NOT NULL`,
    ],
  },
  {
    id: 65,
    name: 'dni_cache',
    // 15 dic 2026: nombre de cada DNI/carnet consultado en Factiliza (RENIEC); se consulta una sola vez
    sql: [
      `CREATE TABLE IF NOT EXISTS dni_cache (doc TEXT PRIMARY KEY, nombre TEXT, nombres TEXT, paterno TEXT, materno TEXT, at INTEGER NOT NULL)`,
    ],
  },
  {
    id: 66,
    name: 'motorizados de Lima',
    // 16 dic 2026: cada pedido de Lima se asigna a un motorizado escaneando su QR (un viaje por pedido y día),
    // para saber la tasa de entrega de cada motorizado
    sql: [
      `CREATE TABLE IF NOT EXISTS motorizados (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, nombre TEXT NOT NULL, celular TEXT, activo INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS moto_viajes (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, store_id INTEGER NOT NULL, moto_id INTEGER NOT NULL, dia TEXT NOT NULL,
        resultado TEXT, nota TEXT, created_at INTEGER NOT NULL, created_by INTEGER, res_at INTEGER, res_by INTEGER, UNIQUE (order_id, dia))`,
      `CREATE INDEX IF NOT EXISTS moto_viajes_dia ON moto_viajes (dia, moto_id)`,
      `CREATE INDEX IF NOT EXISTS moto_viajes_moto ON moto_viajes (moto_id, dia)`,
      `ALTER TABLE orders ADD COLUMN moto_id INTEGER`,
    ],
  },
  {
    id: 67,
    name: 'por resolver',
    // 16 dic 2026: quejas, problemas y clientas que necesitan a una asesora quedan 🆘 arriba hasta que se resuelven
    sql: [
      `ALTER TABLE chats ADD COLUMN resolver_at INTEGER`,
      `ALTER TABLE chats ADD COLUMN resolver_motivo TEXT`,
      `ALTER TABLE chats ADD COLUMN resolver_txt TEXT`,
      `ALTER TABLE chats ADD COLUMN resuelto_at INTEGER`,
      `CREATE INDEX IF NOT EXISTS chats_resolver ON chats (store_id, resolver_at) WHERE resolver_at IS NOT NULL`,
    ],
  },
  {
    id: 68,
    name: 'captura de pago en provincia',
    // 16 dic 2026: cuándo mandó su última captura de pago (para avisar aunque su pedido todavía vaya en camino)
    sql: [`ALTER TABLE chats ADD COLUMN pago_at INTEGER`],
  },
  {
    id: 69,
    name: 'recuperar entregas de Lima',
    // 16 dic 2026: por qué no se entregó (no_contesto | otro_dia | rechazo | otro) y en qué va la recuperación
    // (activa | respondio | recuperada | perdida | sin_respuesta); aviso «el motorizado te está llamando»
    sql: [
      `ALTER TABLE orders ADD COLUMN no_ent TEXT`,
      `ALTER TABLE orders ADD COLUMN recup TEXT`,
      `ALTER TABLE orders ADD COLUMN recup_at INTEGER`,
      `ALTER TABLE orders ADD COLUMN moto_aviso_at INTEGER`,
      `CREATE INDEX IF NOT EXISTS orders_recup ON orders (chat_id, recup_at) WHERE recup IS NOT NULL`,
    ],
  },
  {
    id: 70,
    name: 'gasto de Meta Ads automático',
    // 16 dic 2026: tokens (cifrados) de los portafolios, cuentas publicitarias y último resumen del gasto leído
    sql: [`ALTER TABLE companies ADD COLUMN meta_ads TEXT`],
  },
  {
    id: 71,
    name: 'orden propio de las tiendas',
    // 17 dic 2026: cada persona ordena su lista de tiendas (selector de arriba). Angelo pidió el suyo.
    sql: [
      `ALTER TABLE users ADD COLUMN orden_tiendas TEXT`,
      `UPDATE users SET orden_tiendas = '[10,4,11,8,13]' WHERE lower(email) = 'suyonangelo@gmail.com'`,
    ],
  },
  {
    id: 72,
    name: 'clave dada: sin 🔑 ni 💸 después',
    // 17 dic 2026 (Jordan): con la clave ya dada, el chat no se vuelve a abrir. Se quitan los 🔑/💸 que quedaron después.
    sql: [
      `UPDATE chats SET clave_at = NULL WHERE clave_dada_at IS NOT NULL AND clave_at IS NOT NULL AND clave_at > clave_dada_at`,
      `UPDATE chats SET pago_at = NULL WHERE clave_dada_at IS NOT NULL AND pago_at IS NOT NULL AND pago_at > clave_dada_at`,
    ],
  },
  {
    id: 73,
    name: 'enlace de la planilla de Lima para Google Sheets',
    // 17 dic 2026: el Apps Script de la hoja de Jordan pide la planilla del día con este enlace secreto
    sql: [`ALTER TABLE companies ADD COLUMN planilla_key TEXT`],
  },
  {
    id: 74,
    name: 'autogestión de guías en Shalom (código pendiente)',
    // 17 dic 2026: cambiar quién recoge o la agencia de una guía ya creada (Shalom manda un código de 10 minutos)
    sql: [`ALTER TABLE orders ADD COLUMN autog TEXT`],
  },
  {
    id: 75,
    name: 'reagendado: el envío se reinició y cuenta como agendado de nuevo',
    // 17 dic 2026: 10 paquetes de Jean Sirena con guía del lunes que nunca se dejaron en Shalom (venció el plazo de 24 h)
    sql: [`ALTER TABLE orders ADD COLUMN reagendado_at INTEGER`],
  },
  {
    id: 76,
    name: 'índice de chats por anuncio',
    // 19 dic 2026: el gasto de Meta se reparte por el anuncio (a qué tienda escribieron las clientas de cada anuncio)
    sql: [`CREATE INDEX IF NOT EXISTS chats_ad ON chats (ad_id)`],
  },
  {
    id: 77,
    name: 'reparto de una tienda por fecha',
    // 21 dic 2026 (pedido de Jordan): el número de Falda Cargo (tienda 11) antes vendía el vestido de Angelo.
    // Pedidos creados antes de `hasta` son de `user_id` (Angelo); desde `hasta`, del dueño de la empresa (Jordan).
    sql: [
      `ALTER TABLE stores ADD COLUMN reparto TEXT`,
      `UPDATE stores SET reparto = (SELECT json_object('hasta', 1797224400000, 'user_id', u.id, 'nombre', u.name)
         FROM users u WHERE lower(u.email) = 'suyonangelo@gmail.com')
       WHERE id = 11 AND name = 'Falda Cargo' AND EXISTS (SELECT 1 FROM users WHERE lower(email) = 'suyonangelo@gmail.com')`,
    ],
  },
  {
    id: 78,
    name: 'pedido de Lima al que la asesora le quitó el ✅ LIMA',
    // 21 dic 2026 (pedido de Jordan): quién y cuándo se le quitó el ✅ LIMA (sale en rojo en la hoja y en la cámara)
    sql: [`ALTER TABLE orders ADD COLUMN quitado_at INTEGER`, `ALTER TABLE orders ADD COLUMN quitado_por TEXT`],
  },
  {
    id: 79,
    name: 'jean sirena adelanto 50 por ciento',
    // 21 dic 2026 (pedido de Jordan): en Jean Sirena (tienda 12) el adelanto de provincia es el 50 % del total
    // (según cuántos jeans lleve), ya no S/40 fijo. Los montos exactos salen en «CUENTAS YA HECHAS» del sistema.
    sql: (() => {
      const R = [
        ['Separas con S/40 y el resto', 'Separas con el 50% del total y el resto'],
        ['Separa solo con S/40', 'Separa con el 50% del total'],
        ['separas con solo S/40', 'separas con solo el 50% del total'],
        ['Solo adelantas S/40', 'Solo adelantas el 50%'],
        ['adelanto de S/40', 'adelanto del 50% del total'],
        ['S/40 de adelanto', 'el 50% del total de adelanto'],
        ['Adelanto: S/40', 'Adelanto: S/[50% del total]'],
        ['S/40', 'el 50% del total'],
      ];
      const rep = (col) => R.reduce((e, [a, b]) => `REPLACE(${e}, '${a}', '${b}')`, col);
      const nota = `char(10) || char(10) || '## ADELANTO EN PROVINCIA (21 dic, manda sobre todo lo de arriba)' || char(10) || 'En provincia se separa con el 50% del total, según cuántos jeans lleve (1 jean S/99 → adelanto S/49.50; 2 jeans S/149 → S/74.50; 3 jeans S/189 → S/94.50; por mayor, la mitad del total). Usa los montos de «CUENTAS YA HECHAS». En el formulario pon «Adelanto: S/…» y «Monto restante: S/…» con esos números. Ya NO es S/40 ni S/30. Si pregunta por qué: «Es para separar tu pedido, preciosa 😊 la otra mitad la pagas al recogerlo en la agencia».'`;
      return [
        `UPDATE stores SET order_cfg = json_set(COALESCE(order_cfg, '{}'), '$.adelanto_pct', 50), rev = rev + 1 WHERE id = 12 AND name = 'Jean Sirena'`,
        `UPDATE bot_settings SET ia_prompt = ${rep('ia_prompt')} || ${nota}, ia_knowledge = ${rep('ia_knowledge')}, ia_follow_text = ${rep('ia_follow_text')} WHERE store_id = 12 AND EXISTS (SELECT 1 FROM stores WHERE id = 12 AND name = 'Jean Sirena')`,
        `UPDATE bot_flows SET graph = ${rep('graph')} WHERE store_id = 12 AND EXISTS (SELECT 1 FROM stores WHERE id = 12 AND name = 'Jean Sirena')`,
        `UPDATE quick_replies SET texto = ${rep('texto')} WHERE store_id = 12 AND texto LIKE '%S/40%' AND EXISTS (SELECT 1 FROM stores WHERE id = 12 AND name = 'Jean Sirena')`,
      ];
    })(),
  },
  {
    id: 80,
    name: 'yapes leidos (numero de operacion) para detectar repetidos',
    // 21 dic 2026 (pedido de Jordan): la IA lee de cada captura el monto y el número de operación. El mismo Yape mandado
    // a otro chat u otra tienda (que comparten la cuenta) queda como repetido.
    sql: [
      `CREATE TABLE yapes (id INTEGER PRIMARY KEY, company_id INTEGER, store_id INTEGER NOT NULL, chat_id INTEGER NOT NULL,
        msg_id INTEGER NOT NULL UNIQUE, op TEXT NOT NULL, monto REAL, created_at INTEGER NOT NULL)`,
      `CREATE INDEX yapes_op ON yapes (op)`,
    ],
  },
  {
    id: 81,
    name: 'quitar los avisos de asesora de ventas ya cerradas',
    // 23 dic 2026 (pedido de Jordan): 🆘 puesto ANTES del ✅ LIMA / ✅ PROVINCIA y la clienta no volvió a reclamar después.
    // Se quedan: Yape repetido, avisos puestos después de agendar y los que tomaron texto de un mensaje posterior al ✅.
    sql: [
      `UPDATE chats SET resolver_at = NULL, resuelto_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000, updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
        WHERE resolver_at IS NOT NULL AND COALESCE(resolver_motivo, '') != 'yape_dup'
          AND EXISTS (SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = chats.id AND l.name IN ('✅ LIMA', '✅ PROVINCIA') AND cl.created_at >= chats.resolver_at)
          AND NOT EXISTS (SELECT 1 FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = chats.id AND l.name IN ('✅ LIMA', '✅ PROVINCIA') AND cl.created_at < chats.resolver_at)
          AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = chats.id AND m.direction = 'in' AND COALESCE(m.transcript, m.body, '') != ''
            AND m.created_at > (SELECT MIN(cl.created_at) FROM chat_labels cl JOIN labels l ON l.id = cl.label_id WHERE cl.chat_id = chats.id AND l.name IN ('✅ LIMA', '✅ PROVINCIA'))
            AND instr(COALESCE(chats.resolver_txt, ''), substr(trim(replace(replace(COALESCE(m.transcript, m.body), char(10) || char(10), ' '), char(10), ' ')), 1, 15)) > 0)`,
      `UPDATE stores SET rev = rev + 1 WHERE id IN (SELECT store_id FROM chats WHERE resuelto_at >= (CAST(strftime('%s', 'now') AS INTEGER) - 60) * 1000)`,
    ],
  },
  {
    id: 82,
    name: 'llego a la agencia: escribenos antes de ir',
    // 23 dic 2026 (pedido de Jordan)
    sql: AVISO_ANTES_DE_IR,
  },
  {
    id: 83,
    name: 'llego a la agencia: texto que Meta acepta',
    // 23 dic 2026: Meta rechazaba la plantilla (INCORRECT_CATEGORY). Texto nuevo para las tiendas de Jordan y su grupo
    // (la nota ⏰ ya no va en la plantilla) y se pide la plantilla de nuevo; mientras tanto sale la aprobada de antes.
    sql: [
      `UPDATE automations SET text = 'Hola {nombre}, {saludo} 👋' || char(10) || char(10) || 'Tu pedido #{pedido} ya te espera en la agencia *{sede}* 📦' || char(10) || char(10) || 'No te olvides de llevar tu DNI 🪪 y {pago} 😊' || char(10) || char(10) || '⏰ *Escríbenos con tiempo antes de ir a la agencia*, así te pasamos tu clave sin apuros y recoges tu pedido sin inconvenientes 💕'
        WHERE key = 'en_agencia' AND text LIKE '%antes de ir%'
          AND store_id IN (SELECT s.id FROM stores s JOIN companies c ON c.id = s.company_id WHERE c.plan_status = 'free' AND s.ia_ajena = 0)`,
      `UPDATE automations SET tpl_prev = CASE WHEN tpl_status = 'APPROVED' THEN json_object('name', tpl_name, 'vars', json(COALESCE(tpl_vars, '[]'))) ELSE tpl_prev END,
          tpl_name = NULL, tpl_vars = NULL, tpl_reason = NULL, tpl_status = 'RENOVAR'
        WHERE key = 'en_agencia' AND on_ = 1 AND text LIKE '%ya te espera en la agencia%' AND COALESCE(tpl_status, '') != 'APPROVED'`,
    ],
  },
  {
    id: 84,
    name: 'dias especiales: 24 y 25 dic',
    // 23 dic 2026 (Jordan): el 24 Lima se entrega de 11 a. m. a 6 p. m. (se agenda hasta la 1 p. m.), provincia sale ese día
    // si se agenda antes de las 12; el 25 no se trabaja (lo de después pasa al sábado 26). Solo tiendas de Jordan y su grupo.
    sql: [
      `ALTER TABLE bot_settings ADD COLUMN dias_esp TEXT`,
      `UPDATE bot_settings SET dias_esp = '[{"dia":"2026-12-24","horario":"de 11 a. m. a 6 p. m.","corte_h":13,"prov_corte_h":12,"nota":"Nochebuena"},{"dia":"2026-12-25","cerrado":1,"nota":"Navidad"}]'
        WHERE store_id IN (SELECT s.id FROM stores s JOIN companies c ON c.id = s.company_id WHERE c.plan_status = 'free' AND s.ia_ajena = 0)`,
    ],
  },
  {
    id: 85,
    name: 'dias especiales: agencias Shalom 24 hasta 4 pm, 25 cerradas',
    sql: [
      `UPDATE bot_settings SET dias_esp = '[{"dia":"2026-12-24","horario":"de 11 a. m. a 6 p. m.","corte_h":13,"prov_corte_h":12,"agencia_hasta":16,"nota":"Nochebuena"},{"dia":"2026-12-25","cerrado":1,"agencia_cerrada":1,"nota":"Navidad"}]' WHERE dias_esp LIKE '%2026-12-24%'`,
    ],
  },
  {
    id: 86,
    name: 'guias: por tierra aunque su zona vaya por aereo',
    sql: ['ALTER TABLE orders ADD COLUMN por_tierra INTEGER'],
  },
  {
    id: 87,
    name: 'guias: cual salio por aereo y cual se anulo al pasarla a aereo',
    sql: [
      'ALTER TABLE orders ADD COLUMN guia_aerea INTEGER',
      'ALTER TABLE orders ADD COLUMN guia_anulada TEXT',
      "UPDATE orders SET guia_aerea = 1 WHERE guia_ose IS NOT NULL AND id IN (SELECT order_id FROM order_events WHERE detail LIKE '%por AÉREO%' AND detail LIKE 'Guía creada%')",
    ],
  },
  {
    id: 88,
    name: 'chats: cuándo pidió su clave (sigue en «Piden su clave» hasta que se le dé)',
    sql: [
      'ALTER TABLE chats ADD COLUMN clave_pide_at INTEGER',
      `UPDATE chats SET clave_pide_at = (SELECT MAX(m.created_at) FROM messages m WHERE m.chat_id = chats.id AND m.direction = 'in' AND LOWER(COALESCE(m.transcript, m.body, '')) LIKE '%clave%')
       WHERE id IN (SELECT chat_id FROM orders WHERE chat_id IS NOT NULL AND modo = 'agencia' AND status IN ('enviado', 'en_camino', 'en_agencia', 'falta_abonar'))`,
    ],
  },
  {
    id: 89,
    name: 'tienda11_sin_angelo',
    // 28 dic 2026 (Jordan): Angelo se queda solo con Short Jean Stretch (10) y Salvia Vestido (4), las de su empresa.
    // Sale de Falda Cargo (11) y, si no le queda otra tienda ahí, de la empresa de Jordan. El reparto por fecha se quita:
    // si no, los pedidos de antes del 14 dic (los del vestido) no le saldrían a nadie en Provincia.
    sql: [
      `DELETE FROM member_stores WHERE store_id = 11 AND user_id = (SELECT id FROM users WHERE lower(email) = 'suyonangelo@gmail.com')`,
      `DELETE FROM memberships WHERE role = 'tienda' AND user_id = (SELECT id FROM users WHERE lower(email) = 'suyonangelo@gmail.com')
         AND company_id = (SELECT company_id FROM stores WHERE id = 11)
         AND NOT EXISTS (SELECT 1 FROM member_stores ms JOIN stores s ON s.id = ms.store_id WHERE ms.user_id = memberships.user_id AND s.company_id = memberships.company_id)`,
      `UPDATE users SET orden_tiendas = '[10,4]' WHERE lower(email) = 'suyonangelo@gmail.com'`,
      `UPDATE stores SET reparto = NULL, rev = rev + 1 WHERE id = 11`,
    ]
  },
  {
    id: 90,
    name: 'actividad_equipo',
    // 29 dic 2026 (Jordan): ⏱ Mi equipo. Acciones que no quedaban guardadas: abrir un chat, pasar un QR, imprimir
    // etiquetas y el «latido» (app abierta y moviendo el mouse). Lo demás sale de messages, calls, chat_labels, order_events.
    sql: [
      `CREATE TABLE IF NOT EXISTS actividad (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, store_id INTEGER, chat_id INTEGER, kind TEXT NOT NULL, n INTEGER, at INTEGER NOT NULL)`,
      `CREATE INDEX IF NOT EXISTS actividad_user ON actividad (user_id, at)`,
    ],
  },
  {
    id: 91,
    name: 'retorno_lima',
    // 29 dic 2026 (Jordan): los motorizados traen los paquetes que no entregaron al día siguiente o a los 2 días.
    // Se pasa su QR en «↩️ Retornos» = no entregado + volvió al almacén.
    sql: [
      `ALTER TABLE orders ADD COLUMN retorno_at INTEGER`,
      `ALTER TABLE orders ADD COLUMN retorno_by INTEGER`,
    ],
  },
  {
    id: 92,
    name: 'provincia_demora',
    sql: [`ALTER TABLE orders ADD COLUMN demora_at INTEGER`],
  },
];

let ready = null;

export function ensureSchema(db) {
  if (!ready) {
    ready = migrate(db).catch((e) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

async function migrate(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS _migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL)`
  ).run();
  const { results } = await db.prepare('SELECT id FROM _migrations').all();
  const done = new Set(results.map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    const stmts = m.sql.map((s) => db.prepare(s));
    stmts.push(db.prepare('INSERT INTO _migrations (id, name, applied_at) VALUES (?, ?, ?)').bind(m.id, m.name, Date.now()));
    try {
      await db.batch(stmts);
    } catch (e) {
      // Otro pedido pudo aplicarla al mismo tiempo
      const again = await db.prepare('SELECT id FROM _migrations WHERE id = ?').bind(m.id).first();
      if (!again) throw e;
    }
  }
}
