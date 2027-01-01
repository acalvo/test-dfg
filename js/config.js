/* Configuración de la web. Ver README.md para obtener estos valores. */
var CONFIG = {
  // ID de cliente OAuth de Google Cloud (tipo "Aplicación web"):
  // algo como "1234567890-abcdefg.apps.googleusercontent.com"
  GOOGLE_CLIENT_ID: '911829074855-64mpjadn978npdqiu8npdeeao2fnku11.apps.googleusercontent.com',

  // ID de la hoja de cálculo con las preguntas (lo muestra la pantalla
  // "Administración" al crearla). Es la parte de la URL de la hoja entre
  // "/d/" y "/edit". No es secreto: el acceso lo controla Google.
  SPREADSHEET_ID: '1JPGKiR9zWESJoALImI9RmOUww9SAc-oZl8HTnCI8ul0',

  // Únicas cuentas que pueden usar la web, como hash SHA-256 del correo en
  // minúsculas (para no publicar las direcciones). Para añadir una cuenta:
  //   printf '%s' 'correo@gmail.com' | shasum -a 256
  ALLOWED_EMAIL_HASHES: [
    'eafd824fedfa859449bedb4253e31d6300ffcd7cfeeb9004cb688bb261b51203',
    'bcb45fe9c719b5b6d9a0ed6f0b6aa3473da69298422dafbf24108a30b2d910f0'
  ],

  // Proyecto de Claude que abre el botón «Preguntar a Claude»: es el final de su dirección,
  // claude.ai/project/<ID>. No es secreto: solo lo abre quien tiene acceso en Claude.
  CLAUDE_PROJECT_ID: '01a2d225-c6b3-79a8-b38a-7c4c494e2c12',

  APP_TITLE: 'Test DFG'
};
