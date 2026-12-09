document.addEventListener('DOMContentLoaded', async () => {
  const navContainer = document.getElementById('navbar-container');
  if (navContainer) {
    const resNav = await fetch('/navbar.html');
    navContainer.innerHTML = await resNav.text();
  }

  const resUser = await fetch('/api/sesion');
  if (!resUser.ok) {
    window.location.href = '/login.html';
    return;
  }

  const usuario = await resUser.json();
  window.usuarioActual = usuario;

  const nombresRol = {
    admin: 'ADMINISTRADOR',
    laboratorista: 'LABORATORISTA',
    cliente: 'PACIENTE / CLIENTE'
  };

  const badge = document.getElementById('info-usuario');
  if (badge) {
    badge.textContent = `${usuario.nombre} (${nombresRol[usuario.rol] || usuario.rol.toUpperCase()})`;
  }

  // Control estricto de visibilidad por rol
  if (usuario.rol !== 'admin') {
    document.querySelectorAll('.solo-admin').forEach(el => el.style.display = 'none');
  }

  if (usuario.rol === 'cliente') {
    document.querySelectorAll('.solo-personal').forEach(el => el.style.display = 'none');
    document.querySelectorAll('.solo-cliente').forEach(el => el.style.display = 'inline-block');

    if (!window.location.pathname.includes('cliente.html')) {
      window.location.href = '/cliente.html';
      return;
    }
  }

  document.dispatchEvent(new Event('sesionLista'));
});

function mostrarMensaje(tipo, texto) {
  const caja = document.getElementById('caja-mensaje');
  if (!caja) return;
  caja.className = `alerta-banner ${tipo === 'exito' ? 'alerta-exito' : 'alerta-error'}`;
  caja.textContent = texto;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => { caja.className = 'alerta-banner'; }, 6000);
}