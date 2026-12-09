# BioNexus — Sistema de Gestión Biomédica y Laboratorio Clínico

Aplicación web integral para la administración de estudios clínicos, resultados de laboratorio, mantenimiento de equipos biomédicos y control de sucursales.

## Tecnologías Utilizadas
* **Backend:** Node.js, Express
* **Base de Datos:** MySQL (Vistas, transacciones, subconsultas y funciones de agregación)
* **Seguridad:** Variables de entorno (`dotenv`), cifrado de contraseñas (`bcryptjs`) y control de acceso por roles.

## Roles del Sistema
* **Cliente:** Solicitud y agendamiento de estudios clínicos, pagos en línea y consulta de resultados.
* **Laboratorista:** Captura estructurada de resultados analíticos con unidades y valores de referencia.
* **Administrador:** Gestión de usuarios, sucursales, inventario de equipos biomédicos y emisión de certificados PDF de mantenimiento/calibración.

## Instalación y Configuración Local

1. **Clonar el repositorio e instalar dependencias:**
   ```bash
   git clone [https://github.com/l24212125-del/BioNexus-Sistema-Biomedico.git](https://github.com/l24212125-del/BioNexus-Sistema-Biomedico.git)
   cd BioNexus-Sistema-Biomedico
   npm install

-Configurar variables de entorno:
Crea un archivo .env en la raíz del proyecto con los parámetros de conexión:

Fragmento de código
PORT=3000
DB_HOST=localhost
DB_USER=bionexus_app
DB_PASSWORD=tu_contraseña
DB_NAME=biolabcontrol_db
JWT_SECRET=tu_clave_secreta
