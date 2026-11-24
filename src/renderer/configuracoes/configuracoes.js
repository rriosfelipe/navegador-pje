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

  // ---- extensões de assinatura ----

  const listaExtensoes = document.getElementById('lista-extensoes');

  function linhaExtensao(e) {
    const linha = document.createElement('div');
    linha.className = 'pasta';
    const texto = document.createElement('div');
    texto.className = 'pasta-texto';
    const titulo = document.createElement('span');
    titulo.className = 'opcao-titulo';
    titulo.textContent = e.nome;
    const detalhe = document.createElement('span');
    detalhe.className = 'opcao-detalhe';
    const situacao = e.pendente
      ? `Versão ${e.pendente} baixada; entra quando o navegador for reaberto.`
      : e.versao ? `Instalada, versão ${e.versao}.` : 'Não instalada.';
    detalhe.textContent = `${situacao} ${e.descricao}`;
    texto.append(titulo, detalhe);
    const acoes = document.createElement('div');
    acoes.className = 'pasta-acoes';
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.className = 'botao neutro';
    botao.textContent = e.versao ? 'Remover' : 'Instalar';
    botao.addEventListener('click', async () => {
      botao.disabled = true;
      botao.textContent = e.versao ? 'Removendo…' : 'Baixando…';
      try {
        if (e.versao) {
          mostrarExtensoes(await api.removerExtensaoLoja(e.id));
          avisar(`${e.nome} removida.`);
        } else {
          const r = await api.instalarExtensaoLoja(e.id);
          mostrarExtensoes(r.lista);
          avisar(r.reiniciar ? 'Reabra o navegador para usar a nova versão.' : `${e.nome} instalada. Recarregue a página que pediu a extensão.`);
        }
      } catch (erro) {
        avisar(`Não foi possível: ${String(erro && erro.message || erro).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`);
        carregarExtensoes();
      }
    });
    acoes.append(botao);
    linha.append(texto, acoes);
    return linha;
  }

  function mostrarExtensoes(lista) {
    if (!listaExtensoes) return;
    listaExtensoes.replaceChildren(...(Array.isArray(lista) ? lista : []).map(linhaExtensao));
  }

  async function carregarExtensoes() {
    if (!listaExtensoes || !api.extensoesLoja) return;
    try {
      mostrarExtensoes(await api.extensoesLoja());
    } catch {
      listaExtensoes.textContent = 'Não foi possível ler as extensões.';
    }
  }
  carregarExtensoes();

  // Outra janela (ou o "Não perguntar novamente" ao fechar) pode ter mudado alguma opção.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) carregar(); });
  window.addEventListener('focus', carregar);

  carregar();
})();
