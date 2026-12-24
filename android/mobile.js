'use strict';
// AniQuizz sur téléphone : touche Retour.
window.ednidRetour = () => {
  const modal = document.querySelector('#modalRoot .modal-bg');
  if (modal) {
    modal.click(); // toucher à côté ferme la fenêtre, comme sur PC
    if (modal.isConnected) document.getElementById('modalRoot').replaceChildren();
    return true;
  }
  const quit = document.querySelector('.game #quit'); // en pleine partie, le logo ne fait rien
  if (quit) {
    if (confirm('Quitter la partie en cours ?')) quit.click();
    return true;
  }
  if (S.view === 'home') return false;
  document.getElementById('brand').click();
  return true;
};

// Chaque nouvel écran commence en haut
(() => {
  let last = '';
  const view = document.getElementById('view');
  new MutationObserver(() => {
    const screen = S.view + (view.firstElementChild ? view.firstElementChild.className : '');
    if (screen !== last) view.scrollTop = 0;
    last = screen;
  }).observe(view, { childList: true });
})();
