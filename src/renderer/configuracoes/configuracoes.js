'use strict';

// Página pje://configuracoes/: lê e grava as opções do navegador (canais pje:config*).
(() => {
  const api = window.pje || {};

  // Mensagem mostrada depois de cada mudança: [ligada, desligada].
  const AVISOS = {
    restaurarSessao: [
      'Na próxima vez, o navegador reabre as abas que estavam abertas.',
      'Na próxima vez, o navegador abre só a página inicial.'
    ],
    confirmarFechar: [
      'O navegador vai perguntar antes de fechar uma janela com várias abas.',
      'A janela fecha direto, sem perguntar.'
    ],
    senhasPreencherAoAbrir: [
      'Usuário e senha entram sozinhos assim que a página de login abrir.',
      'Usuário e senha só entram quando você clicar no campo.'
    ],
    senhasEntrarAutomatico: [
      'O login será enviado sozinho depois de preencher usuário e senha.',
      'Usuário e senha serão preenchidos, mas o envio fica com você.'
    ],
    otpEnviarAutomatico: [
      'O código será enviado sozinho depois de preenchido.',
      'O código será preenchido, mas o envio fica com você.'
    ],
    sessaoManterAtivo: [
      'A sessão das abas do PJe será renovada a cada 5 minutos.',
      'A sessão expira no tempo normal do tribunal; o aviso continua aparecendo.'
    ]
  };

  const campos = [...document.querySelectorAll('[data-chave]')];
  let config = {};
  let avisoTimer = null;

  function avisar(msg) {
    const a = document.getElementById('aviso');
    a.textContent = msg;
    a.classList.add('visivel');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('visivel'), 2600);
  }

  // Interruptor: marcado = ligado. Botões de opção de "ao abrir": "restaurar" = ligado.
  function valorDoCampo(campo) {
    return campo.type === 'radio' ? campo.value === 'restaurar' : campo.checked;
  }

  function mostrar(c) {
    config = c && typeof c === 'object' ? c : {};
    for (const campo of campos) {
      const ligado = config[campo.dataset.chave] !== false;
      if (campo.type === 'radio') campo.checked = (campo.value === 'restaurar') === ligado;
      else campo.checked = ligado;
      campo.disabled = false;
    }
  }

  async function carregar() {
    try {
      mostrar(await api.config());
    } catch {
      mostrar({});
      avisar('Não foi possível ler as configurações.');
    }
  }

  for (const campo of campos) {
    campo.addEventListener('change', async () => {
      if (campo.type === 'radio' && !campo.checked) return;
      const chave = campo.dataset.chave;
      const desejado = valorDoCampo(campo);
      const grupo = campos.filter((c) => c.dataset.chave === chave);
      grupo.forEach((c) => { c.disabled = true; });
      try {
        mostrar(await api.definirConfig(chave, desejado));
        const ligado = config[chave] !== false;
        avisar(AVISOS[chave][ligado ? 0 : 1]);
      } catch {
        mostrar(config);
        avisar('Não foi possível alterar a configuração.');
      }
    });
  }

  // Outra janela (ou o "Não perguntar novamente" ao fechar) pode ter mudado alguma opção.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
  window.addEventListener('focus', carregar);

  carregar();
})();
