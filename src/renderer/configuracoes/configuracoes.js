'use strict';

// Página pje://configuracoes/: lê e grava as opções do navegador (canais pje:config*).
(() => {
  const api = window.pje || {};

  // Mensagem mostrada depois de cada mudança. Interruptores: [ligada, desligada]; listas: por valor.
  const AVISOS = {
    tema: {
      sistema: 'As telas do navegador seguem o tema do Windows.',
      claro: 'As telas do navegador ficam sempre claras.',
      escuro: 'As telas do navegador ficam sempre escuras.'
    },
    dicasAtrasar: [
      'As dicas do PJe aparecem só com o mouse parado. Recarregue as abas abertas.',
      'As dicas do PJe voltam a aparecer a cada passagem do mouse. Recarregue as abas abertas.'
    ],
    restaurarSessao: [
      'Na próxima vez, o navegador reabre as abas que estavam abertas.',
      'Na próxima vez, o navegador abre só a página inicial.'
    ],
    confirmarFechar: [
      'O navegador vai perguntar antes de fechar uma janela com várias abas.',
      'A janela fecha direto, sem perguntar.'
    ],
    downloadsAcao: {
      salvar: 'Os downloads vão direto para a pasta escolhida.',
      'perguntar-local': 'O navegador vai perguntar onde salvar cada arquivo.',
      perguntar: 'O navegador vai perguntar se abre ou salva cada arquivo.'
    },
    downloadsAbrirAoConcluir: [
      'Documentos e imagens abrem sozinhos quando o download terminar.',
      'Os arquivos baixados não abrem sozinhos.'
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
    sessaoLimiteHoras: {
      8: 'A renovação para depois de 8 horas sem uso.',
      12: 'A renovação para depois de 12 horas sem uso.',
      24: 'A renovação para depois de 24 horas sem uso.',
      0: 'A renovação segue enquanto a aba do PJe estiver aberta.'
    },
    sessaoManterAtivo: [
      'A sessão das abas do PJe será renovada a cada 5 minutos.',
      'A sessão expira no tempo normal do tribunal; o aviso continua aparecendo.'
    ]
  };

  const campos = [...document.querySelectorAll('[data-chave]')];
  const pastaTexto = document.getElementById('pasta-downloads');
  const pastaAlterar = document.getElementById('pasta-alterar');
  const pastaPadrao = document.getElementById('pasta-padrao');
  let config = {};
  let avisoTimer = null;

  function avisar(msg) {
    const a = document.getElementById('aviso');
    a.textContent = msg;
    a.classList.add('visivel');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => a.classList.remove('visivel'), 2600);
  }

  const ehLista = (campo) => campo.dataset.tipo === 'lista';

  // Lista: o valor do botão escolhido. Interruptor: marcado = ligado. "Ao abrir": "restaurar" = ligado.
  function valorDoCampo(campo) {
    if (ehLista(campo)) return campo.value;
    return campo.type === 'radio' ? campo.value === 'restaurar' : campo.checked;
  }

  function mostrar(c) {
    config = c && typeof c === 'object' ? c : {};
    for (const campo of campos) {
      const valor = config[campo.dataset.chave];
      if (ehLista(campo)) campo.checked = valor === campo.value;
      else if (campo.type === 'radio') campo.checked = (campo.value === 'restaurar') === (valor !== false);
      else campo.checked = valor !== false;
      campo.disabled = false;
    }
    if (pastaTexto) pastaTexto.textContent = config.downloadsPasta || '—';
    if (pastaAlterar) pastaAlterar.disabled = false;
    if (pastaPadrao) pastaPadrao.hidden = config.downloadsPastaPadrao !== false;
    mostrarCertificados(Array.isArray(config.certificadosLembrados) ? config.certificadosLembrados : []);
  }

  // Sites em que a pessoa marcou "lembrar" ao escolher o certificado, cada um com "Esquecer".
  function mostrarCertificados(sites) {
    const lista = document.getElementById('certificados-lembrados');
    const vazio = document.getElementById('certificados-vazio');
    if (!lista || !vazio) return;
    lista.replaceChildren(...sites.map((site) => {
      const li = document.createElement('li');
      const nome = document.createElement('span');
      nome.className = 'pasta-caminho';
      nome.textContent = site;
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.className = 'botao neutro';
      botao.textContent = 'Esquecer';
      botao.setAttribute('aria-label', `Esquecer o certificado lembrado em ${site}`);
      botao.addEventListener('click', async () => {
        botao.disabled = true;
        try {
          mostrar(await api.esquecerCertificado(site));
          avisar(`Na próxima vez, ${site} volta a perguntar qual certificado usar.`);
        } catch {
          botao.disabled = false;
          avisar('Não foi possível esquecer o certificado.');
        }
      });
      li.append(nome, botao);
      return li;
    }));
    lista.hidden = !sites.length;
    vazio.hidden = !!sites.length;
  }

  function aviso(chave) {
    const textos = AVISOS[chave];
    if (!textos) return '';
    if (Array.isArray(textos)) return textos[config[chave] !== false ? 0 : 1];
    return textos[config[chave]] || '';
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
        avisar(aviso(chave));
      } catch {
        mostrar(config);
        avisar('Não foi possível alterar a configuração.');
      }
    });
  }

  if (pastaAlterar) {
    pastaAlterar.addEventListener('click', async () => {
      const antes = config.downloadsPasta;
      pastaAlterar.disabled = true;
      try {
        mostrar(await api.escolherPastaDownloads());
        if (config.downloadsPasta !== antes) avisar('Os downloads vão para a pasta escolhida.');
      } catch {
        mostrar(config);
        avisar('Não foi possível trocar a pasta.');
      }
    });
  }

  if (pastaPadrao) {
    pastaPadrao.addEventListener('click', async () => {
      try {
        mostrar(await api.pastaDownloadsPadrao());
        avisar('Os downloads voltaram para a pasta padrão.');
      } catch {
        avisar('Não foi possível trocar a pasta.');
      }
    });
  }

  // Outra janela (ou o "Não perguntar novamente" ao fechar) pode ter mudado alguma opção.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
  window.addEventListener('focus', carregar);

  carregar();
})();
