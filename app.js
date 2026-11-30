// ====== CONFIG FIREBASE ======
const firebaseConfig = {
  apiKey: "AIzaSyC4LYuGvDah-5G8lvP-rNucxr-Aijlrvvs",
  authDomain: "nous-dw.firebaseapp.com",
  databaseURL: "https://nous-dw-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "nous-dw",
  storageBucket: "nous-dw.firebasestorage.app",
  messagingSenderId: "46961778673",
  appId: "1:46961778673:web:5353b74fcfeffb251e2e50",
};
firebase.initializeApp(firebaseConfig);

// ====== APP CHECK ======
// Atteste que la requête vient bien de cette appli, et pas d'un script ou d'une
// copie du site : la clé Firebase est publique (elle est dans ce fichier), elle
// ne prouve rien à elle seule. Sans App Check, connaître le code du couple
// suffisait à lire la base depuis n'importe où.
//
// Clé publique par nature : elle vit dans la page, comme la clé Firebase.
// C'est le domaine autorisé sur la clé (creativirtuel-dw.github.io) qui fait
// la protection, pas son secret.
//
// Fournisseur : reCAPTCHA **Enterprise**. Google a fermé la saisie du vieux
// reCAPTCHA v3 dans la console App Check ; et la clé créée par le formulaire
// « classique » est de toute façon une clé Enterprise, les deux produits
// ayant fusionné. Se tromper de fournisseur ici passe inaperçu — la console
// accepte n'importe quelle chaîne — jusqu'au jour où l'on active
// l'application des règles et où plus rien ne passe.
const APPCHECK_SITE_KEY = '6LdDFZotAAAAALTTFYRkGDUQJ8YFQddjgqrKeQmt';

if(APPCHECK_SITE_KEY && firebase.appCheck){
  try{
    firebase.appCheck().activate(
      new firebase.appCheck.ReCaptchaEnterpriseProvider(APPCHECK_SITE_KEY),
      true   // renouvellement automatique du jeton
    );
  }catch(err){
    console.error('App Check non activé :', err);
  }
}

const db = firebase.database();
const auth = firebase.auth();

// Authentification anonyme : chaque appareil obtient une identité vérifiable,
// sans aucun login à taper. Les règles de sécurité exigent d'être authentifié.
function ensureAuth(){
  if(auth.currentUser) return Promise.resolve(auth.currentUser);
  return auth.signInAnonymously().then(cred => cred.user);
}

// ====== ÉTAT LOCAL ======
let me = { name: '', id: '' };          // id = 'p1' ou 'p2'
let partnerId = '';
let roomCode = '';
let roomRef = null;
let state = null;                        // dernier snapshot de la room
let currentDrawnCard = null;
let currentCardCategory = null;
let adminUnlockedThisSession = false;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

// ====== ADMIN (code de protection pour éditer/supprimer) ======
function adminStorageKey(){ return 'nousdeux_admin_' + roomCode; }

function isAdminUnlocked(){
  if(adminUnlockedThisSession) return true;
  try{
    return sessionStorage.getItem(adminStorageKey()) === 'true';
  }catch(e){ return false; }
}

function unlockAdminLocally(){
  adminUnlockedThisSession = true;
  try{ sessionStorage.setItem(adminStorageKey(), 'true'); }catch(e){}
}

function handleAdminLockClick(){
  if(isAdminUnlocked()){
    // re-verrouiller
    adminUnlockedThisSession = false;
    try{ sessionStorage.removeItem(adminStorageKey()); }catch(e){}
    render();
    return;
  }

  const existingPin = state && state.adminPin;

  if(!existingPin){
    const newPin = prompt("Aucun code admin n'est encore défini pour cette room.\nChoisis un code (4 chiffres ou plus) qui protégera l'édition/suppression des cartes et paliers :");
    if(!newPin || newPin.trim().length < 4){
      if(newPin !== null) alert("Le code doit faire au moins 4 caractères.");
      return;
    }
    roomRef.child('adminPin').set(newPin.trim()).then(() => {
      unlockAdminLocally();
      render();
    });
    return;
  }

  const entered = prompt("Code admin requis pour modifier/supprimer :");
  if(entered === null) return;
  if(entered.trim() === existingPin){
    unlockAdminLocally();
    render();
  } else {
    alert("Code incorrect.");
  }
}

// ====== PERSISTENCE LOCALE (identité du joueur sur ce téléphone) ======
function loadLocalIdentity(){
  try{
    const raw = localStorage.getItem('nousdeux_identity');
    if(raw) return JSON.parse(raw);
  }catch(e){}
  return null;
}
function saveLocalIdentity(obj){
  try{ localStorage.setItem('nousdeux_identity', JSON.stringify(obj)); }catch(e){}
}

// ====== DÉMARRAGE ======
window.addEventListener('DOMContentLoaded', () => {
  ensureAuth().catch(err => console.error('Auth anonyme échouée :', err));
  const saved = loadLocalIdentity();
  if(saved && saved.name && saved.room){
    $('#input-name').value = saved.name;
    $('#input-room').value = saved.room;
  }
  $('#btn-join').addEventListener('click', () => joinRoom());
  // Dernière room connue : on s'y reconnecte directement, sans montrer le
  // formulaire — sauf si on vient de toucher la room en haut à gauche pour en changer.
  let changer = false;
  try{ changer = sessionStorage.getItem('nousdeux_changer_room') === '1'; sessionStorage.removeItem('nousdeux_changer_room'); }catch(e){}
  // Connexion automatique ratée (pas de réseau, room pleine…) : dès qu'une
  // erreur s'affiche, le formulaire réapparaît avec elle.
  new MutationObserver(() => {
    if($('#login-error').textContent) $('#screen-login').classList.remove('auto-connexion');
  }).observe($('#login-error'), { childList:true, characterData:true, subtree:true });
  if(saved && saved.name && saved.room && !changer){
    $('#screen-login').classList.add('auto-connexion');
    joinRoom(true);
  }
  $('.topbar-room').addEventListener('click', changerDeRoom);
  setupTabs();
  setupPlayView();
  setupContentView();
  setupRewardsView();
  setupHistoryView();
  setupBattleCards();
  $('#btn-admin-lock-content').addEventListener('click', handleAdminLockClick);
  $('#btn-admin-lock-rewards').addEventListener('click', handleAdminLockClick);
});

// Toucher la room en haut à gauche : on revient au formulaire (prérempli)
// pour taper un autre code. Rechargement propre, sans l'animation d'ouverture.
function changerDeRoom(){
  if(!confirm('Changer de couple ?\n\nTu vas revenir à l’écran du code. Pour revenir ici, il suffira de retaper « ' + roomCode + ' » avec ton prénom.')) return;
  try{ sessionStorage.setItem('nousdeux_changer_room', '1'); }catch(e){}
  location.reload();
}

function joinRoom(auto){
  const name = $('#input-name').value.trim();
  const room = $('#input-room').value.trim().toUpperCase().replace(/\s+/g,'-');
  const errEl = $('#login-error');
  errEl.textContent = '';
  if(auto !== true) $('#screen-login').classList.remove('auto-connexion');

  if(!name){ errEl.textContent = "Indique ton prénom."; return; }
  if(!room){ errEl.textContent = "Indique un code de couple."; return; }

  roomCode = room;
  roomRef = db.ref('rooms/' + roomCode);

  ensureAuth().then(() => roomRef.once('value')).then(snap => {
    const data = snap.val();

    if(!data || !data.players){
      // Nouvelle room : je deviens p1
      me = { name, id: 'p1' };
      partnerId = 'p2';
      const initial = {
        players: { p1: name, p2: null },
        scores: { p1: 0, p2: 0 },
        customCards: {},
        customRewards: {},
        history: {}
      };
      return roomRef.set(initial).then(() => startApp());
    }

    // Room existante : suis-je déjà p1 ou p2 (même prénom) ?
    if(data.players.p1 && data.players.p1.toLowerCase() === name.toLowerCase()){
      me = { name, id:'p1' }; partnerId='p2';
    } else if(data.players.p2 && data.players.p2.toLowerCase() === name.toLowerCase()){
      me = { name, id:'p2' }; partnerId='p1';
    } else if(!data.players.p2){
      // Je rejoins en tant que p2
      me = { name, id:'p2' }; partnerId='p1';
      return roomRef.child('players/p2').set(name).then(() => startApp());
    } else if(!data.players.p1){
      me = { name, id:'p1' }; partnerId='p2';
      return roomRef.child('players/p1').set(name).then(() => startApp());
    } else {
      errEl.textContent = "Cette room a déjà deux joueurs avec d'autres prénoms. Utilise le même prénom que la première fois, ou un autre code.";
      return;
    }
    startApp();
  }).catch(err => {
    errEl.textContent = "Erreur de connexion. Vérifie ta connexion internet.";
    console.error(err);
  });
}

function startApp(){
  saveLocalIdentity({ name: me.name, room: roomCode });
  $('#screen-login').classList.remove('active', 'auto-connexion');
  $('#screen-main').classList.add('active');
  $('#room-label').textContent = roomCode;

  syncPushSubscription();
  if(typeof suiviDemarrer === 'function') suiviDemarrer();   // suivi des usages (suivi.js)
  // Coffre déjà ouvert sur cet appareil ? On reprend la phrase sans rien demander.
  coffreReprendre().then(() => render());

  let premiereFois = true;
  roomRef.on('value', snap => {
    state = snap.val();
    if(!state) return;
    if(premiereFois){
      premiereFois = false; pcPurgerArchives();
      if(typeof absenceSignaler === 'function') absenceSignaler();
      // Ouverte en touchant une notification : on va directement au bon jeu (25/11/2026).
      let aller = '';
      try{ aller = new URLSearchParams(location.search).get('aller') || ''; }catch(e){}
      if(aller && typeof clocheAller === 'function'){
        try{ history.replaceState(null, '', location.pathname); }catch(e){}
        setTimeout(() => clocheAller(aller), 50);
      }
      else if(typeof rappelOuverture === 'function') rappelOuverture();
    }
    render();
  });
}

// ====== RENDU GLOBAL ======
function render(){
  if(!state) return;

  // Scores
  const myScore = state.scores ? (state.scores[me.id]||0) : 0;
  const partnerScore = state.scores ? (state.scores[partnerId]||0) : 0;
  $('#name-me').textContent = me.name;
  $('#val-me').textContent = myScore;
  $('#name-partner').textContent = state.players[partnerId] || 'En attente…';
  $('#val-partner').textContent = partnerScore;

  // Le bandeau et le picker sont maintenant gérés entièrement dans renderPendingCard()

  renderPendingCard();
  if(typeof renderCatPage === 'function') renderCatPage();
  renderCartePlein();
  renderJDS();
  renderSoiree();
  renderPhotoDefi();
  pdCheckGageDeadline();
  renderPushBanner();
  renderBattle();
  if(typeof renderSynchro === 'function') renderSynchro();
  if(typeof renderCloche === 'function') renderCloche();
  renderOsmose();
  renderModeCouple();
  renderEvenement();
  renderQDJ();
  renderPenseToi();
  if(typeof renderAvent === 'function') renderAvent();
  renderParcours();
  renderEnvies();
  renderCoffreJour();
  renderPlaisirs();
  if(typeof renderSuivi === 'function') renderSuivi();
  renderBattleCards();
  renderRewards();
  renderHistory();
  renderCustomCards();
  renderCoffre();
  renderPhotosArchive();
  renderAdminLockButtons();
}

// Accueil (gros bouton « Jouer ») ou page des jeux (les 7 boutons) ?
let jeuxOuvert = false;
function panneauJeuOuvert(){ return jdsActive || photoActive || battleActive || soireeActive || (typeof synchroActive !== 'undefined' && synchroActive) || (typeof catPageActive !== 'undefined' && !!catPageActive); }
function ouvrirJeux(){ jeuxOuvert = true; render(); window.scrollTo(0, 0); }
function fermerJeux(){ jeuxOuvert = false; render(); window.scrollTo(0, 0); }
// Vrai quand l'accueil est affiché : ni page des jeux, ni panneau de jeu ouvert.
function accueilVisible(){ return !jeuxOuvert && !panneauJeuOuvert(); }

function renderPendingCard(){
  const catPicker = $('#cat-picker');
  const turnBanner = $('#turn-banner');
  const jouerBtn = $('#jouer-btn');
  const jeuxEntete = $('#jeux-entete');

  // Quand un panneau de jeu est ouvert, on masque tout le reste.
  if(panneauJeuOuvert()){
    jouerBtn.style.display = 'none';
    jeuxEntete.style.display = 'none';
    catPicker.style.display = 'none';
    turnBanner.style.display = 'none';
  }

  const allPending = getPendingEntries();
  const mine = allPending.filter(([k,p]) => p.by === me.id);
  const toValidate = allPending.filter(([k,p]) => p.by !== me.id && p.status === 'review');

  const full = allPending.length >= MAX_PENDING;

  // Les cartes en attente ne sont plus sur l'accueil : elles vivent dans le
  // volet de la cloche (cloche.js). On les construit quand même à chaque rendu.
  if(!panneauJeuOuvert()){
    jouerBtn.style.display = jeuxOuvert ? 'none' : '';
    jeuxEntete.style.display = jeuxOuvert ? '' : 'none';
    catPicker.style.display = jeuxOuvert ? 'grid' : 'none';
    turnBanner.style.display = jeuxOuvert ? '' : 'none';
  }
  // le bouton "Jeu de société" n'est jamais bloqué par la file d'attente
  $$('.cat-btn').forEach(b => { if(['jds','photo','battle','soiree','synchro'].concat(typeof CAT_PAGES !== 'undefined' ? CAT_PAGES : []).indexOf(b.dataset.cat) === -1) b.classList.toggle('disabled', full); });
  turnBanner.textContent = full
    ? `🚫 File pleine (${MAX_PENDING}/${MAX_PENDING}) — touche pour voir les cartes (dans les notifications)`
    : `✦ Pioche une carte (${allPending.length}/${MAX_PENDING} en attente)`;
  turnBanner.classList.toggle('turn-banner-lien', allPending.length > 0);
  turnBanner.onclick = allPending.length ? () => clocheOuvrir() : null;

  // Pastilles rouges sur les tuiles de jeux et le bouton Jouer (cloche.js).
  if(typeof renderPastillesJeux === 'function') renderPastillesJeux();

  // Saisie en cours dans une carte du volet de la cloche : on ne reconstruit
  // pas les listes, sinon le texte tapé serait effacé à la moindre mise à jour.
  const actif = document.activeElement;
  if(actif && /^(TEXTAREA|INPUT)$/.test(actif.tagName) && actif.closest('#cloche-cartes')) return;

  const labelMap = { question:'💬 Question', defi:'🔥 Défi', gage:'😈 Cap ou pas' };

  // Cartes que JE dois valider (jouées et déjà répondues/réalisées par mon/ma partenaire)
  const toValSection = $('#pending-to-validate-section');
  const toValList = $('#pending-to-validate-list');
  toValSection.style.display = toValidate.length ? 'block' : 'none';
  toValList.innerHTML = '';
  toValidate.forEach(([key, p]) => toValList.appendChild(construireCarteAValider(key, p)));

  // Mes cartes : soit je dois encore répondre/agir (drafting), soit j'attends la validation (review)
  const mineSection = $('#pending-mine-section');
  const mineList = $('#pending-mine-list');
  mineSection.style.display = mine.length ? 'block' : 'none';
  mineList.innerHTML = '';
  mine.forEach(([key, p]) => {
    const row = construireCarteMine(key, p);
    // Un appui sur le texte d'une carte à jouer la rouvre en plein écran.
    if(p.status !== 'review'){
      const t = row.querySelector('.pending-text');
      if(t){ t.classList.add('pending-text-ouvrir'); t.addEventListener('click', () => cpOuvrir(key, false)); }
    }
    mineList.appendChild(row);
  });

  // Le reste de la file, pour qu'aucune carte comptée dans les 5 ne soit invisible :
  // · piochée par l'autre et pas encore jouée → on attend (rien à faire ici) ;
  // · piochée par un joueur qui n'est plus dans la room → on peut la retirer.
  const joueurs = (state && state.players) || {};
  const autres = allPending.filter(([k,p]) => p.by !== me.id && !(p.by === partnerId && p.status === 'review'));
  const autreSection = $('#pending-autre-section');
  const autreList = $('#pending-autre-list');
  autreSection.style.display = autres.length ? 'block' : 'none';
  autreList.innerHTML = '';
  autres.forEach(([key, p]) => {
    const orpheline = !p.by || !joueurs[p.by] || (p.by !== partnerId);
    const row = document.createElement('div');
    row.className = 'pending-card waiting';
    row.innerHTML = orpheline
      ? `<div class="pending-card-top">
           <span class="pending-cat">${labelMap[p.cat]||'Carte'}</span>
           <span class="pending-who">ancien joueur</span>
         </div>
         <p class="pending-text">${escapeHtml(p.text||'')}</p>
         <div class="skip-note">Cette carte a été piochée par un joueur qui n'est plus dans la partie : personne ne peut la jouer.</div>
         <div class="pending-actions"><button class="btn-ghost pending-retirer">Retirer de la file</button></div>`
      : `<div class="pending-card-top">
           <span class="pending-cat">${labelMap[p.cat]||'Carte'}</span>
           <span class="pending-who">chez ${escapeHtml(joueurs[p.by]||'')}</span>
         </div>
         <div class="skip-note">⏳ ${escapeHtml(joueurs[p.by]||'Ton/ta partenaire')} a pioché cette carte et ne l'a pas encore jouée.</div>
         ${rappelHTML('carte_' + key, p.cat === 'question' ? 'question' : 'defi')}`;
    const retirer = row.querySelector('.pending-retirer');
    if(retirer) retirer.addEventListener('click', () => roomRef.child('pendingCards/' + key).remove());
    autreList.appendChild(row);
  });
}

// Une carte jouée par l'autre, à valider (liste de la cloche ET page d'un jeu).
function construireCarteAValider(key, p){
  const labelMap = { question:'💬 Question', defi:'🔥 Défi', gage:'😈 Cap ou pas' };
  const row = document.createElement('div');
  row.className = 'pending-card';
  const answerBlock = p.answer
    ? `<div class="pending-answer"><span class="pending-answer-label">Sa réponse :</span> ${escapeHtml(p.answer)}</div>`
    : '';
  const commentBlock = p.comment
    ? `<div class="pending-answer"><span class="pending-answer-label">${p.cat === 'gage' ? 'Sa réponse' : 'Son commentaire'} :</span> ${escapeHtml(p.comment)}</div>`
    : '';
  // Carte photo : tant qu'elle n'est pas ouverte, on ne peut pas valider —
  // sinon on validerait sans avoir rien vu.
  const photoBlock = p.sms
    ? smsNoteValidation(state.players[p.by])
    : p.photo
    ? (p.photoData
        ? `<div class="pc-ouvrir-zone" id="pc-zone-${key}">
             <button class="btn-primary pc-ouvrir">📸 Ouvrir la photo (${Math.round(PC_VUE_MS/1000)} s)</button>
             <p class="pc-note">Une seule fois : elle disparaît ensuite.</p>
           </div>`
        : `<div class="pc-note">📸 Photo déjà ouverte — elle reste 12 h dans le dev mod en cas de contestation.</div>`)
    : '';
  row.innerHTML = `
    <div class="pending-card-top">
      <span class="pending-cat">${labelMap[p.cat]||'Carte'}</span>
      <span class="pending-who">${escapeHtml(state.players[p.by]||'')}</span>
    </div>
    <p class="pending-text">${escapeHtml(p.text)}</p>
    ${photoBlock}
    ${answerBlock}
    ${commentBlock}
    ${['question', 'defi', 'gage'].indexOf(p.cat) !== -1 && !p.pdGage ? `<textarea class="pending-retour-input" rows="2" placeholder="Ta réponse à ${escapeHtml(state.players[p.by]||'ton/ta partenaire')} (optionnel)…"></textarea>` : ''}
    <div class="pending-actions" ${p.photo && p.photoData ? 'style="display:none;"' : ''}>
      ${p.pdGage
        ? `<button class="btn-ghost pending-refuse">Pas réalisé (+${PD_POINTS} pour moi)</button>
           <button class="btn-primary pending-validate">Gage réalisé ✓</button>`
        : `<button class="btn-ghost pending-refuse">Refuser</button>
           <button class="btn-primary pending-validate">Valider ! +${p.pts}</button>`}
    </div>
    ${p.pdGage ? `<div class="skip-note">⏳ À valider avant le ${pdGageDeadlineLabel(p.pdGage.deadline)} (${pdGageRestant(p.pdGage.deadline)}). Sans validation, le gage s'annule et tu prends ${PD_POINTS} points.</div>` : ''}
  `;
  const retour = () => { const c = row.querySelector('.pending-retour-input'); return c ? c.value.trim() : ''; };
  row.querySelector('.pending-refuse').addEventListener('click', () => validatePending(key, false, retour()));
  row.querySelector('.pending-validate').addEventListener('click', () => validatePending(key, true, retour()));
  const ouvrir = row.querySelector('.pc-ouvrir');
  if(ouvrir) ouvrir.addEventListener('click', () => ouvrirPhotoCarte(key, p, row.querySelector('.pc-ouvrir-zone')));
  return row;
}

// Une de MES cartes (à jouer, ou en attente de validation). Sert à la liste
// sous les tuiles ET à l'affichage plein écran de la carte qu'on vient de piocher.
function construireCarteMine(key, p){
  const labelMap = { question:'💬 Question', defi:'🔥 Défi', gage:'😈 Cap ou pas' };
  const row = document.createElement('div');
  row.className = 'pending-card' + (p.status === 'review' ? ' waiting' : '');

  if(p.status === 'review'){
    row.innerHTML = `
      <div class="pending-card-top">
        <span class="pending-cat">${labelMap[p.cat]||'Carte'}</span>
        <span class="pending-who">+${p.pts} en attente…</span>
      </div>
      <p class="pending-text">${escapeHtml(p.text)}</p>
      ${p.sms ? `<div class="sms-recu">📱 Photo envoyée par SMS : ${escapeHtml(state.players[partnerId]||'ton/ta partenaire')} doit la valider.</div>` : ''}
      ${p.answer ? `<div class="pending-answer"><span class="pending-answer-label">Ta réponse :</span> ${escapeHtml(p.answer)}</div>` : ''}
      ${p.comment ? `<div class="pending-answer"><span class="pending-answer-label">Ton commentaire :</span> ${escapeHtml(p.comment)}</div>` : ''}
      ${rappelHTML('carte_' + key, 'valider')}
      <div class="pending-actions">
        ${p.pdGage ? '' : `<button class="btn-ghost pending-cancel">Annuler (0 point)</button>`}
      </div>
      ${p.pdGage ? `<div class="skip-note">⏳ ${escapeHtml(state.players[p.pdGage.author]||'')} doit valider avant le ${pdGageDeadlineLabel(p.pdGage.deadline)}.</div>` : ''}
    `;
    const cancelBtn = row.querySelector('.pending-cancel');
    if(cancelBtn) cancelBtn.addEventListener('click', () => cancelPending(key));

  } else {
    const skipsUsed = getSkipCount(me.id, p.cat);
    const limitReached = skipsUsed >= SKIP_LIMIT;
    const skipNote = `<div class="skip-note">${limitReached ? '🚫 Limite de passes atteinte pour cette catégorie' : `Passes utilisées dans cette catégorie : ${skipsUsed}/${SKIP_LIMIT}`}</div>`;

    if(p.photo || smsDemandePhoto(p.text)){
      // Carte photo : au choix, depuis l'appli (photo vue quelques secondes) ou
      // par SMS — « Le SMS est envoyé » confirme alors que la carte est réalisée.
      const skipOrPenaltyBtn = p.pdGage
        ? ''
        : (limitReached
          ? `<button class="btn-ghost pending-penalty">Accepter de perdre ${SKIP_PENALTY} points</button>`
          : `<button class="btn-ghost pending-nope">Non, je passe</button>`);
      row.innerHTML = `
        <div class="pending-card-top">
          <span class="pending-cat">📸 ${labelMap[p.cat]||'Carte'}</span>
          <span class="pending-who">+${p.pts} si validé</span>
        </div>
        <p class="pending-text">${escapeHtml(p.text)}</p>
        ${p.pdGage
          ? `<div class="skip-note">🎯 Gage accepté à la place des ${PD_POINTS} points. ${escapeHtml(state.players[p.pdGage.author]||'')} doit le valider avant le ${pdGageDeadlineLabel(p.pdGage.deadline)} — sinon il s'annule et tu perds les ${PD_POINTS} points.</div>`
          : skipNote}
        ${smsConsigne(true)}
        ${smsChoixAppli('<button class="btn-primary pending-photo">📸 Envoyer depuis l’appli</button>')}
        ${smsBouton('data-carte-sms-ouvrir')}
        <div class="pending-actions">
          ${skipOrPenaltyBtn}
          <button class="btn-primary" data-carte-sms>✓ Le SMS est envoyé</button>
        </div>
      `;
      if(!p.pdGage){
        if(limitReached){
          row.querySelector('.pending-penalty').addEventListener('click', () => payPenalty(key));
        } else {
          row.querySelector('.pending-nope').addEventListener('click', () => skipCard(key));
        }
      }
      row.querySelector('[data-carte-sms-ouvrir]').addEventListener('click', () => smsOuvrir(p.text));
      row.querySelector('.pending-photo').addEventListener('click', () => envoyerPhotoCarte(key, row));

    } else if(p.cat === 'question'){
      const skipOrPenaltyBtn = limitReached
        ? `<button class="btn-ghost pending-penalty">Accepter de perdre ${SKIP_PENALTY} points</button>`
        : `<button class="btn-ghost pending-cancel">Non, je passe</button>`;
      row.innerHTML = `
        <div class="pending-card-top">
          <span class="pending-cat">${labelMap[p.cat]||'Carte'}</span>
          <span class="pending-who">+${p.pts} si validé</span>
        </div>
        <p class="pending-text">${escapeHtml(p.text)}</p>
        ${skipNote}
        <textarea class="pending-answer-input" placeholder="Écris ta réponse ici…" rows="3"></textarea>
        <div class="pending-actions">
          ${skipOrPenaltyBtn}
          <button class="btn-primary pending-submit">Envoyer pour validation</button>
        </div>
      `;
      if(limitReached){
        row.querySelector('.pending-penalty').addEventListener('click', () => payPenalty(key));
      } else {
        row.querySelector('.pending-cancel').addEventListener('click', () => skipCard(key));
      }
      row.querySelector('.pending-submit').addEventListener('click', () => {
        const text = row.querySelector('.pending-answer-input').value.trim();
        if(!text) return;
        submitAnswer(key, text);
      });


    } else {
      // défi / gage : pas de texte de réponse, juste fait ou non
      // (le défi a en plus un commentaire optionnel visible par le/la partenaire)
      const skipOrPenaltyBtn = p.pdGage
        ? ''
        : (limitReached
          ? `<button class="btn-ghost pending-penalty">Accepter de perdre ${SKIP_PENALTY} points</button>`
          : `<button class="btn-ghost pending-nope">Non, je passe</button>`);
      const nomAutre = escapeHtml(state.players[partnerId]||'ton/ta partenaire');
      const commentField = p.cat === 'defi'
        ? `<textarea class="pending-comment-input" placeholder="Petit commentaire pour ${nomAutre} (optionnel)…" rows="2"></textarea>`
        : p.cat === 'gage'   // Cap ou pas (24/11/2026) : certaines cartes demandent de décrire quelque chose
        ? `<textarea class="pending-comment-input pending-cap-input" placeholder="Écris ici ta réponse ou ce que tu décris : ${nomAutre} la lira avant de valider…" rows="3"></textarea>`
        : '';
      row.innerHTML = `
        <div class="pending-card-top">
          <span class="pending-cat">${labelMap[p.cat]||'Carte'}</span>
          <span class="pending-who">+${p.pts} si validé</span>
        </div>
        <p class="pending-text">${escapeHtml(p.text)}</p>
        ${p.pdGage
          ? `<div class="skip-note">🎯 Gage accepté à la place des ${PD_POINTS} points. ${escapeHtml(state.players[p.pdGage.author]||'')} doit le valider avant le ${pdGageDeadlineLabel(p.pdGage.deadline)} — sinon il s'annule et tu perds les ${PD_POINTS} points.</div>`
          : skipNote}
        ${commentField}
        <div class="pending-actions">
          ${skipOrPenaltyBtn}
          <button class="btn-primary pending-ok">OK, c'est fait !</button>
        </div>
      `;
      if(!p.pdGage){
        if(limitReached){
          row.querySelector('.pending-penalty').addEventListener('click', () => payPenalty(key));
        } else {
          row.querySelector('.pending-nope').addEventListener('click', () => skipCard(key));
        }
      }
      row.querySelector('.pending-ok').addEventListener('click', () => {
        const commentInput = row.querySelector('.pending-comment-input');
        markDone(key, commentInput ? commentInput.value.trim() : '');
      });
    }
  }

  // Case « version + intime » (intime.js), sous le texte d'une carte à jouer.
  if(p.status !== 'review' && typeof itHTML === 'function'){
    const t = row.querySelector('.pending-text');
    if(t) t.insertAdjacentHTML('afterend', itHTML(key, p));
  }

  const sms = row.querySelector('[data-carte-sms]');
  if(sms) sms.addEventListener('click', () => envoyerCarteParSms(key));
  return row;
}

// ====== COFFRE (phrase secrète des photos) ======
function renderCoffre(){
  const bloc = $('#coffre-bloc');
  if(!bloc) return;
  if(!coffreDisponible()){
    bloc.innerHTML = '<p class="coffre-txt">Ce navigateur ne sait pas chiffrer : les photos ne peuvent pas être envoyées.</p>';
    return;
  }
  // Le code de chiffrement (secret.js) est déposé UNE fois dans la room depuis le dev mod ;
  // ensuite chaque téléphone le récupère tout seul.
  const depose = !!(state && state.codeSecret);
  const admin = isAdminUnlocked();

  if(depose){
    if(!secretContenu){
      bloc.innerHTML = '<p class="coffre-titre">🔐 Activation du code secret…</p>';
      secretAssurer().then(() => render(), () => {});
      return;
    }
    bloc.innerHTML = `
      <p class="coffre-titre">🔐 Code secret déposé dans votre espace</p>
      <p class="coffre-txt">Vos deux téléphones l'utilisent tout seuls : les photos partent chiffrées et le contenu HOT s'ouvre, sans jamais le redemander.</p>
      ${admin ? '<button class="btn-ghost" id="coffre-retirer">Retirer le code de votre espace (dev mod)</button>' : ''}`;
    const ret = $('#coffre-retirer');
    if(ret) ret.addEventListener('click', () => {
      if(!confirm("Retirer le code secret de votre espace ? Le contenu HOT et les photos ne s'ouvriront plus sur vos téléphones tant qu'il n'aura pas été redéposé.")) return;
      roomRef.child('codeSecret').remove();
      secretOublier();
      render();
    });
    return;
  }

  // Pas encore déposé.
  const local = secretLireCode();
  bloc.innerHTML = `
    <p class="coffre-titre">🔒 Code secret pas encore déposé dans votre espace</p>
    <p class="coffre-txt">Le code de chiffrement doit être déposé une seule fois, par l'un de vous deux, depuis le dev mod. Ensuite, vos deux téléphones l'utilisent tout seuls.</p>
    ${!admin ? '<p class="coffre-txt"><b>Ouvre le dev mod pour le déposer.</b></p>'
      : local ? '<button class="btn-primary" id="coffre-deposer-local">Déposer le code de ce téléphone</button><p class="coffre-txt coffre-note">Ce téléphone connaît déjà le code : un appui suffit, rien à retaper.</p>'
      : '<button class="btn-primary" id="coffre-deposer">Déposer le code secret</button>'}
    <p class="coffre-erreur" id="coffre-erreur"></p>`;
  const depLocal = $('#coffre-deposer-local');
  if(depLocal) depLocal.addEventListener('click', async () => {
    depLocal.disabled = true; depLocal.textContent = 'Vérification…';
    const bon = await secretEssayer(local).catch(() => false);
    if(!bon){
      // Code mémorisé périmé : on l'oublie et on demande le bon.
      secretOublier();
      secretDemander().then(() => render(), () => render());
      return;
    }
    await roomRef.child('codeSecret').set(local);
    await secretOuvrirCoffre(local);
    render();
  });
  const dep = $('#coffre-deposer');
  if(dep) dep.addEventListener('click', () => secretDemander().then(() => render(), () => {}));
}

function renderAdminLockButtons(){
  const unlocked = isAdminUnlocked();
  [$('#btn-admin-lock-content'), $('#btn-admin-lock-rewards')].forEach(btn => {
    if(!btn) return;
    btn.textContent = unlocked ? '🔧 dev. mod actif' : '🔧 dev. mod';
    btn.title = unlocked ? 'Mode admin actif — appuie pour reverrouiller' : 'Déverrouiller le mode admin';
    btn.classList.toggle('unlocked', unlocked);
  });
  const dangerZone = $('#danger-zone');
  if(dangerZone) dangerZone.style.display = unlocked ? 'block' : 'none';

  // L'onglet Historique n'existe que pour l'admin.
  const histTab = $('#tab-history');
  if(histTab){
    histTab.style.display = unlocked ? '' : 'none';
    const histView = $('#view-history');
    if(!unlocked && histView && histView.classList.contains('active')){
      // on reverrouille alors qu'on est sur l'historique : retour à "Jouer"
      $$('.tab').forEach(t=>t.classList.remove('active'));
      $$('.view').forEach(v=>v.classList.remove('active'));
      const playTab = document.querySelector('.tab[data-view="view-play"]');
      if(playTab) playTab.classList.add('active');
      $('#view-play').classList.add('active');
    }
  }
}

// ====== TABS ======
function setupTabs(){
  $$('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      // Toucher « Jouer » en bas depuis la page des jeux ramène à l'accueil.
      if(tab.dataset.view === 'view-play' && tab.classList.contains('active') && jeuxOuvert && !panneauJeuOuvert()) fermerJeux();
      $$('.tab').forEach(t=>t.classList.remove('active'));
      $$('.view').forEach(v=>v.classList.remove('active'));
      tab.classList.add('active');
      $('#'+tab.dataset.view).classList.add('active');
      if(tab.dataset.view === 'view-parcours') prcOuvert();
    });
  });
}

// ====== VUE JEU ======
function setupPlayView(){
  $('#jouer-btn').addEventListener('click', ouvrirJeux);
  $('#pt-tuile').addEventListener('click', ptToucherTuile);
  $('#jeux-retour').addEventListener('click', fermerJeux);
  $$('.cat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if(btn.classList.contains('locked')){ mcSignalerVerrou(); return; }
      if(btn.classList.contains('disabled')) return;
      if(btn.dataset.cat === 'jds'){ openJDS(); return; }
      if(btn.dataset.cat === 'photo'){ openPhoto(); return; }
      if(btn.dataset.cat === 'battle'){ openBattle(); return; }
      if(btn.dataset.cat === 'synchro'){ openSynchro(); return; }
      if(btn.dataset.cat === 'soiree'){ openSoiree(); return; }
      if(typeof CAT_PAGES !== 'undefined' && CAT_PAGES.indexOf(btn.dataset.cat) !== -1){ catPageOuvrir(btn.dataset.cat); return; }
      drawCard(btn.dataset.cat);
    });
  });
  const back = $('#jds-back');
  if(back) back.addEventListener('click', closeJDS);
  const pback = $('#photo-back');
  if(pback) pback.addEventListener('click', closePhoto);
  const bback = $('#battle-back');
  if(bback) bback.addEventListener('click', closeBattle);
  const syback = $('#synchro-back');
  if(syback) syback.addEventListener('click', closeSynchro);
  const sback = $('#soiree-back');
  if(sback) sback.addEventListener('click', closeSoiree);
  // Les actions des boutons sont ré-attribuées dynamiquement à chaque rendu (cf. renderPendingCard)
}

// ====== JEU DE SOCIÉTÉ (pari sur une partie physique) ======
let jdsActive = false;

function openJDS(){ jdsActive = true; render(); }
function closeJDS(){ jdsActive = false; render(); }

// « À distance » a fusionné avec « Défi », et « Surprise » n'existe plus :
// les cartes perso déjà enregistrées dans Firebase sont ramenées vers Défi.
function normCat(cat){
  return (cat === 'distance' || cat === 'surprise') ? 'defi' : cat;
}

function getActiveDefaultCards(){
  const disabled = (state && state.disabledDefaults) || {};
  return DEFAULT_CARDS.filter(c => !disabled[c.id] && mcCarteAutorisee(c));
}

function getAllCardsForCategory(cat){
  const activeDefaults = getActiveDefaultCards();
  const customForCat = [];
  if(state && state.customCards){
    Object.entries(state.customCards).forEach(([key, c]) => {
      if(normCat(c.cat) === cat) customForCat.push({...c, id:key, cat, custom:true});
    });
  }
  const defaults = activeDefaults.filter(c => c.cat === cat);
  return defaults.concat(customForCat);
}

const MAX_PENDING = 5;

function getPendingEntries(){
  if(!state.pendingCards) return [];
  return Object.entries(state.pendingCards).sort((a,b)=> a[1].ts - b[1].ts);
}

const SKIP_LIMIT = 5;
const SKIP_PENALTY = 15;

function getSkipCount(playerId, cat){
  return (state.skipCounts && state.skipCounts[playerId] && state.skipCounts[playerId][cat]) || 0;
}

function drawCard(cat){
  const pending = getPendingEntries();
  if(pending.length >= MAX_PENDING) return; // file pleine, on bloque

  const pool = getAllCardsForCategory(cat);
  if(pool.length === 0) return;
  const card = pool[Math.floor(Math.random()*pool.length)];
  const realCat = cat;

  const key = db.ref('rooms/'+roomCode+'/pendingCards').push().key;
  roomRef.child('pendingCards/'+key).set({
    by: me.id,
    cat: realCat,
    text: card.text,
    pts: card.pts,
    photo: card.photo ? true : null,
    adulte: card.adulte ? true : null,
    status: 'drafting', // en cours de réponse/réalisation par celui/celle qui a pioché
    answer: '',
    ts: Date.now()
  }).then(() => cpOuvrir(key, true));   // la carte s'ouvre en plein écran (carte-plein.js)
}

// La photo prise remplace la réponse écrite : la carte part en validation
// avec son image, que le/la partenaire devra ouvrir.
function envoyerPhotoCarte(key, row){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  const bouton = row.querySelector('.pending-photo');

  pcChoisirPhoto(dataUrl => {
    if(!dataUrl){ if(bouton) bouton.textContent = '📸 Envoyer depuis l’appli'; return; }
    if(bouton){ bouton.textContent = 'Envoi…'; bouton.disabled = true; }
    pcProteger(dataUrl, protegee => {
      roomRef.update({
        ['pendingCards/'+key+'/status']: 'review',
        ['pendingCards/'+key+'/photoData']: protegee,
        ['skipCounts/'+me.id+'/'+pending.cat]: 0
      });
      notifyPartner('📸 Une photo t' + String.fromCharCode(39) + 'attend',
        me.name + ' a répondu en photo. Tu ne la verras que ' + Math.round(PC_VUE_MS/1000) + ' secondes !', 'valider');
    });
  });
}

// Ouverture par le/la destinataire : PC_VUE_MS d'affichage, puis la photo
// quitte la carte pour l'archive — et les boutons de validation apparaissent.
function ouvrirPhotoCarte(key, pending, zoneEl){
  // La même carte peut être affichée deux fois (cloche + page du jeu) : on
  // prend la zone de la carte touchée.
  const zone = zoneEl || document.getElementById('pc-zone-' + key);
  if(!zone || !pending.photoData) return;

  pcMontrer(zone, pending.photoData, () => {
    const updates = {};
    updates['pendingCards/' + key + '/photoData'] = null;
    updates['pendingCards/' + key + '/photoVue'] = Date.now();
    pcArchiver(updates, key, pending.photoData, pending.by, pending.text);
    roomRef.update(updates);
  });
}

function submitAnswer(key, answerText){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  // On "accepte" la carte : le compteur de passes de cette catégorie repart à zéro.
  roomRef.update({
    ['pendingCards/'+key+'/status']: 'review',
    ['pendingCards/'+key+'/answer']: answerText,
    ['skipCounts/'+me.id+'/'+pending.cat]: 0
  });
  notifyPartner('✍️ Une carte à valider', me.name + ' a répondu à une carte.', 'valider');
}

// « Le SMS est envoyé » : la carte passe en attente de validation chez l'autre.
function envoyerCarteParSms(key){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  roomRef.update({
    ['pendingCards/'+key+'/status']: 'review',
    ['pendingCards/'+key+'/sms']: Date.now(),
    ['skipCounts/'+me.id+'/'+pending.cat]: 0
  });
  notifyPartner('📱 Une photo par SMS', me.name + ' t' + String.fromCharCode(39) + 'a envoyé sa photo par SMS : regarde tes messages et valide la carte.', 'valider');
}

function markDone(key, comment){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  roomRef.update({
    ['pendingCards/'+key+'/status']: 'review',
    ['pendingCards/'+key+'/comment']: comment || '',
    ['skipCounts/'+me.id+'/'+pending.cat]: 0
  });
  notifyPartner('✅ Une carte à valider', me.name + ' a fait sa carte : ' + pending.text.slice(0, 60), 'valider');
}

function skipCard(key){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  if(pending.pdGage) return; // un gage de Défi Photo ne se passe pas
  if(getSkipCount(me.id, pending.cat) >= SKIP_LIMIT) return; // protection, le bouton ne devrait plus être visible

  const histKey = db.ref('rooms/'+roomCode+'/history').push().key;
  const updates = {};
  updates['pendingCards/'+key] = null;
  updates['skipCounts/'+me.id+'/'+pending.cat] = getSkipCount(me.id, pending.cat) + 1;
  updates['history/'+histKey] = {
    who: me.name, cat: pending.cat, text: pending.text, pts: 0, validated: 'skipped', ts: Date.now()
  };
  roomRef.update(updates);
}

function payPenalty(key){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  if(pending.pdGage) return;

  const histKey = db.ref('rooms/'+roomCode+'/history').push().key;
  const updates = {};
  updates['pendingCards/'+key] = null;
  updates['scores/'+me.id] = (state.scores[me.id]||0) - SKIP_PENALTY;
  updates['skipCounts/'+me.id+'/'+pending.cat] = 0; // on "accepte" la conséquence, le compteur repart à zéro
  updates['history/'+histKey] = {
    who: me.name, cat: pending.cat, text: pending.text, pts: -SKIP_PENALTY, validated: 'penalty', ts: Date.now()
  };
  roomRef.update(updates);
}

function cancelPending(key){
  // Retrait d'une carte déjà répondue/réalisée (statut "review"), avant validation par le/la partenaire.
  // N'affecte pas le compteur de passes (ce n'est pas un "passe", juste un retrait).
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by !== me.id) return;
  if(pending.pdGage) return;
  roomRef.child('pendingCards/'+key).remove();
}

function validatePending(key, approved, retour){
  const pending = state.pendingCards && state.pendingCards[key];
  if(!pending || pending.by === me.id) return; // seul le/la partenaire peut valider

  // Gage de Défi Photo refusé par son auteur : le gage saute, les points s'appliquent.
  if(pending.pdGage && !approved){
    pdGageFallback(key, pending, 'Gage refusé par son auteur — bascule sur les points');
    return;
  }

  const drawerId = pending.by;
  const pts = approved ? pending.pts : 0;
  const updates = {};
  updates['scores/' + drawerId] = (state.scores[drawerId]||0) + pts;
  updates['pendingCards/'+key] = null;

  const histKey = db.ref('rooms/'+roomCode+'/history').push().key;
  updates['history/' + histKey] = {
    who: state.players[drawerId], cat: pending.cat, text: pending.text,
    answer: pending.answer || '', comment: pending.comment || '',
    pts: pts, validated: approved, ts: Date.now(), retour: retour || ''
  };
  // Retour à consulter par celui/celle qui a joué (24/11/2026) : la carte, sa réponse,
  // la réponse du/de la partenaire, validé ou non. On garde les 20 derniers.
  updates['retours/' + drawerId + '/' + histKey] = {
    cat: pending.cat, texte: pending.text, reponse: pending.comment || pending.answer || '',
    retour: retour || '', valide: !!approved, pts: pts, de: me.id, ts: Date.now()
  };
  Object.entries((state.retours && state.retours[drawerId]) || {})
    .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0)).slice(19)
    .forEach(([k]) => { updates['retours/' + drawerId + '/' + k] = null; });

  roomRef.update(updates);

  const extrait = retour ? ' « ' + retour.slice(0, 90) + (retour.length > 90 ? '…' : '') + ' »' : '';
  notifyPartner(
    approved ? '🎉 Carte validée' : '🙅 Carte refusée',
    (approved ? me.name + ' a validé ta carte : +' + pts + ' points !'
              : me.name + ' n' + String.fromCharCode(39) + 'a pas validé ta carte.') + extrait,
    'resultat');
}

// ====== RENDU DU PANNEAU "JEU DE SOCIÉTÉ" ======
let jdsFinalizing = false;

function renderJDS(){
  const panel = $('#jds-panel');
  if(!panel) return;
  if(!jdsActive){ panel.style.display = 'none'; return; }
  panel.style.display = 'flex';

  const body = $('#jds-body');
  const j = state.jds || null;
  const partnerName = state.players[partnerId] || 'ton/ta partenaire';

  const bothValidated = j && j.validated && j.validated.p1 && j.validated.p2;
  const bothOpened   = j && j.opened   && j.opened.p1   && j.opened.p2;
  const hasWinner    = j && j.winner;

  // ---------- PHASE : RÉSOLU ----------
  if(hasWinner){
    const winnerId = j.winner;
    const loserId  = winnerId === 'p1' ? 'p2' : 'p1';
    const winnerName = state.players[winnerId] || '';
    const winnerGain = (j.gains && j.gains[winnerId]) || '';
    body.innerHTML = `
      <div class="jds-winner">
        <div class="jds-lock-icon">🎉</div>
        <div class="jds-winner-name">${escapeHtml(winnerName)} a gagné !</div>
        <div class="jds-gain-box">
          <span class="jds-label">Gain à honorer</span>
          <div class="jds-winner-gain">${escapeHtml(winnerGain)}</div>
        </div>
        <div class="jds-smoke"><span class="jds-smoke-puff">💨</span><br>Le gain de ${escapeHtml(state.players[loserId]||'')} est parti en fumée…</div>
      </div>
      <button class="btn-primary" id="jds-new">🎲 Nouveau pari</button>
    `;
    $('#jds-new').addEventListener('click', startNewBet);
    return;
  }

  // ---------- PHASE : VOTE (les deux ont ouvert la carte) ----------
  if(bothValidated && bothOpened){
    const votes = j.votes || {};
    const myVote = votes[me.id];
    const bothVoted = votes.p1 && votes.p2;
    const agree = bothVoted && votes.p1 === votes.p2;

    if(bothVoted && agree){ finalizeJDS(votes.p1, j); }

    let statusHtml = '';
    if(bothVoted && !agree){
      statusHtml = `
        <p class="jds-status">🤔 Vous avez désigné des gagnants différents. Remettez-vous d'accord, puis recommencez.</p>
        <button class="btn-ghost" id="jds-revote">Recommencer le vote</button>`;
    } else if(myVote){
      statusHtml = `<p class="jds-status">Ton choix est enregistré. En attente de <strong>${escapeHtml(partnerName)}</strong>…</p>`;
    }

    body.innerHTML = `
      <div class="jds-card">
        <span class="jds-label">La partie est finie — qui a gagné ?</span>
        <div class="jds-vote-row">
          <button class="jds-vote-btn ${myVote===me.id?'chosen':''}" data-vote="${me.id}">${escapeHtml(me.name)}</button>
          <button class="jds-vote-btn ${myVote===partnerId?'chosen':''}" data-vote="${partnerId}">${escapeHtml(partnerName)}</button>
        </div>
        ${statusHtml}
      </div>
    `;
    body.querySelectorAll('.jds-vote-btn').forEach(b => {
      b.addEventListener('click', () => voteWinner(b.dataset.vote));
    });
    const revote = $('#jds-revote');
    if(revote) revote.addEventListener('click', resetVotes);
    return;
  }

  // ---------- PHASE : VERROUILLÉ (les deux gains sont scellés) ----------
  if(bothValidated){
    const iOpened = j.opened && j.opened[me.id];
    body.innerHTML = `
      <div class="jds-locked">
        <div class="jds-lock-icon">🔒</div>
        <h4>Vos gains sont scellés</h4>
        <p>Jouez votre partie pour de vrai. Quand c'est terminé, chacun ouvre la carte pour révéler le gain du gagnant.</p>
      </div>
      ${ iOpened
        ? `<p class="jds-status">✅ Tu as ouvert ta carte. En attente de <strong>${escapeHtml(partnerName)}</strong>…</p>`
        : `<button class="btn-primary" id="jds-open">🔓 Ouvrir la carte (partie terminée)</button>` }
    `;
    const openBtn = $('#jds-open');
    if(openBtn) openBtn.addEventListener('click', openLockedCard);
    return;
  }

  // ---------- PHASE : SAISIE DES GAINS ----------
  const iValidated = j && j.validated && j.validated[me.id];
  const partnerValidated = j && j.validated && j.validated[partnerId];
  const myGain = (j && j.gains && j.gains[me.id]) || '';

  if(iValidated){
    // Gain masqué (illisible), mais modifiable en cliquant tant que les deux
    // partenaires n'ont pas tous les deux validé (ici le partenaire n'a pas encore validé).
    body.innerHTML = `
      <div class="jds-card">
        <span class="jds-label">Ton gain est scellé 🔒</span>
        <button class="jds-masked" id="jds-edit" title="Clique pour modifier ton gain">
          <span class="jds-masked-dots">• • • • • • • •</span>
          <span class="jds-masked-hint">Masqué — clique pour modifier</span>
        </button>
      </div>
      <p class="jds-status">En attente du gain de <strong>${escapeHtml(partnerName)}</strong>…</p>
    `;
    $('#jds-edit').addEventListener('click', editMyGain);
    return;
  }

  body.innerHTML = `
    <div class="jds-card">
      <span class="jds-label">Ton gain secret</span>
      <textarea class="jds-gain-input" id="jds-gain-input" rows="3" maxlength="200" placeholder="Ce que tu remportes si TU gagnes la partie…">${escapeHtml(myGain)}</textarea>
      <button class="btn-primary" id="jds-validate">Valider mon gain 🔒</button>
    </div>
    <p class="jds-status">${ partnerValidated
      ? `<strong>${escapeHtml(partnerName)}</strong> a déjà scellé son gain. À toi !`
      : `Personne ne verra ton gain tant que la partie n'est pas jouée.` }</p>
  `;
  $('#jds-validate').addEventListener('click', () => {
    const t = $('#jds-gain-input').value.trim();
    if(!t) return;
    validateMyGain(t);
  });
}

function validateMyGain(text){
  const updates = {};
  updates['jds/gains/'+me.id] = text;
  updates['jds/validated/'+me.id] = true;
  if(!state.jds || !state.jds.ts) updates['jds/ts'] = Date.now();
  roomRef.update(updates);
}

function editMyGain(){
  // Repasse mon gain en "non validé" : l'éditeur se rouvre (pré-rempli avec le texte
  // existant). Possible seulement tant que les deux n'ont pas verrouillé ensemble.
  roomRef.child('jds/validated/'+me.id).set(false);
}

function openLockedCard(){ roomRef.child('jds/opened/'+me.id).set(true); }
function voteWinner(id){ roomRef.child('jds/votes/'+me.id).set(id); }
function resetVotes(){ roomRef.child('jds/votes').remove(); }
function startNewBet(){ roomRef.child('jds').remove(); }

function finalizeJDS(winnerId, j){
  if(jdsFinalizing) return;
  jdsFinalizing = true;
  // Transaction : un seul des deux appareils fixe le gagnant et écrit l'historique.
  roomRef.child('jds/winner').transaction(
    cur => (cur ? undefined : winnerId),
    (err, committed, snap) => {
      jdsFinalizing = false;
      if(!err && committed && snap && snap.val() === winnerId){
        const loserId = winnerId === 'p1' ? 'p2' : 'p1';
        const histKey = db.ref('rooms/'+roomCode+'/jdsHistory').push().key;
        roomRef.child('jdsHistory/'+histKey).set({
          winnerName: state.players[winnerId] || '',
          winnerGain: (j.gains && j.gains[winnerId]) || '',
          loserName:  state.players[loserId] || '',
          loserGain:  (j.gains && j.gains[loserId]) || '',
          ts: Date.now()
        });
        roomRef.child('jds/resolvedTs').set(Date.now());
      }
    }
  );
}

// ====== VUE RÉCOMPENSES ======
function setupRewardsView(){
  $('#btn-add-reward').addEventListener('click', () => {
    let form = $('#inline-add-reward');
    if(form){ form.remove(); $('#btn-add-reward').textContent = '+ Ajouter un palier'; return; }
    form = document.createElement('div');
    form.id = 'inline-add-reward';
    form.className = 'add-reward-form active';
    form.innerHTML = `
      <input type="number" id="new-reward-pts" placeholder="Seuil de points (ex: 150)" min="5" step="5">
      <input type="text" id="new-reward-desc" placeholder="Description de la récompense" maxlength="120">
      <button class="btn-primary" id="confirm-add-reward">Ajouter</button>
    `;
    $('#view-rewards').insertBefore(form, $('#btn-add-reward'));
    $('#btn-add-reward').textContent = 'Annuler';
    $('#confirm-add-reward').addEventListener('click', () => {
      const pts = parseInt($('#new-reward-pts').value, 10);
      const desc = $('#new-reward-desc').value.trim();
      if(!pts || !desc) return;
      const key = db.ref('rooms/'+roomCode+'/customRewards').push().key;
      roomRef.child('customRewards/'+key).set({ pts, desc });
      form.remove();
      $('#btn-add-reward').textContent = '+ Ajouter un palier';
    });
  });

  $('#btn-reset-scores').addEventListener('click', () => {
    const ok = confirm(
      "Ça va remettre les deux scores à 0, vider l'historique, vider les cartes en attente, réinitialiser les compteurs de passes et remettre l'Osmose à 0, oublier les questions Battle déjà posées, et annuler un pari « Jeu de société » ainsi qu'un « T’as la date ? » en cours.\n\nLes cartes/paliers personnalisés et l'historique secret des paris ne sont PAS touchés.\n\nConfirmer la réinitialisation ?"
    );
    if(!ok) return;
    roomRef.update({
      'scores/p1': 0,
      'scores/p2': 0,
      'history': null,
      'pendingCards': null,
      'skipCounts': null,
      'jds': null,
      'photoDefi': null,
      'battle': null,
      'battleVues': null,
      'synchro': null,
      'synchroVues': null,
      'synchroJour': null,
      'synchroStats': null,
      'osmose': 0,
      'gagesVus': null,
      'qdj': null
    });
  });
}

function renderRewards(){
  const myScore = state.scores ? (state.scores[me.id]||0) : 0;
  const partnerScore = state.scores ? (state.scores[partnerId]||0) : 0;
  // Chaque palier se débloque avec le score INDIVIDUEL de chacun.
  $('#team-score').textContent = myScore;
  const nomAutre = state.players[partnerId] || 'Ton/ta partenaire';

  let all = DEFAULT_REWARDS.map((r,i) => ({...r, id:'r'+i, custom:false}));
  if(state.customRewards){
    Object.entries(state.customRewards).forEach(([key,r]) => all.push({...r, custom:true, id:key}));
  }
  const disabledRewards = (state.disabledRewards) || {};
  all = all.filter(r => !disabledRewards[r.id]);
  all.sort((a,b)=>a.pts-b.pts);

  const list = $('#rewards-list');
  list.innerHTML = '';
  all.forEach(r => {
    const unlocked = myScore >= r.pts;
    const autreOk = partnerScore >= r.pts;
    const div = document.createElement('div');
    div.className = 'reward-card' + (unlocked?' unlocked':'');
    div.innerHTML = `
      <div class="reward-badge">${r.pts}</div>
      <div class="reward-body">
        <div class="reward-points">${unlocked ? 'Débloqué pour toi' : 'Encore ' + (r.pts - myScore) + ' pts'}</div>
        <div class="reward-desc">${escapeHtml(r.desc)}</div>
        <div class="reward-autre">${escapeHtml(nomAutre)} : ${autreOk ? 'débloqué ✓' : 'encore ' + (r.pts - partnerScore) + ' pts'}</div>
      </div>
      ${unlocked ? '<div class="reward-check">✓</div>' : ''}
      ${isAdminUnlocked() ? `<button class="ccard-del reward-del" data-id="${r.id}" data-custom="${r.custom}">✕</button>` : ''}
    `;
    if(isAdminUnlocked()){
      div.querySelector('.reward-del').addEventListener('click', () => {
        if(r.custom){ roomRef.child('customRewards/'+r.id).remove(); }
        else { roomRef.child('disabledRewards/'+r.id).set(true); }
      });
    }
    list.appendChild(div);
  });
}

// ====== VUE CONTENU (cartes perso) ======
let showOnlyBlanks = false;

function setupContentView(){
  let selectedCat = 'question';
  $$('#seg-newcat .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('#seg-newcat .seg-btn').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      selectedCat = btn.dataset.cat;
    });
  });
  $('#input-card-points').addEventListener('input', (e) => {
    $('#points-display').textContent = e.target.value;
  });
  $('#form-add-card').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#input-card-text').value.trim();
    const pts = parseInt($('#input-card-points').value, 10);
    if(!text) return;
    const key = db.ref('rooms/'+roomCode+'/customCards').push().key;
    roomRef.child('customCards/'+key).set({ cat:selectedCat, text, pts, by: me.name });
    $('#input-card-text').value = '';
  });

  $('#btn-filter-blanks').addEventListener('click', () => {
    showOnlyBlanks = !showOnlyBlanks;
    $('#btn-filter-blanks').classList.toggle('active', showOnlyBlanks);
    renderCustomCards();
  });
}

const BLANK_MARKER = '[ … complète ici ]';

function renderCustomCards(){
  const wrap = $('#custom-cards-list');
  const toolbar = $('#custom-cards-toolbar');
  wrap.innerHTML = '';

  if(!isAdminUnlocked()){
    toolbar.style.display = 'none';
    return;
  }
  toolbar.style.display = 'block';

  const iconMap = { question:'💬', defi:'🔥', gage:'😈' };
  const disabled = (state && state.disabledDefaults) || {};

  const defaults = DEFAULT_CARDS
    .filter(c => !disabled[c.id])
    .map(c => ({ ...c, custom:false }));

  const customs = [];
  if(state && state.customCards){
    Object.entries(state.customCards).forEach(([key,c]) => customs.push({...c, id:key, cat:normCat(c.cat), custom:true}));
  }
  customs.sort((a,b)=> (b.ts||0)-(a.ts||0));

  let all = defaults.concat(customs);

  const totalBlanks = all.filter(c => c.text.includes(BLANK_MARKER)).length;
  $('#btn-filter-blanks').textContent = showOnlyBlanks
    ? `🔍 Toutes les cartes (${all.length})`
    : `🔍 Afficher seulement les cartes à compléter (${totalBlanks})`;

  if(showOnlyBlanks){
    all = all.filter(c => c.text.includes(BLANK_MARKER));
  }

  if(all.length === 0){
    wrap.innerHTML = showOnlyBlanks
      ? '<p class="empty-state">Plus aucune carte à compléter — tout est rempli !</p>'
      : '<p class="empty-state">Plus aucune carte active. Ajoutez-en une !</p>';
    return;
  }

  all.forEach(c => {
    const row = document.createElement('div');
    row.className = 'custom-card-row';
    const adminBtns = isAdminUnlocked() ? `
      <button class="ccard-edit" data-id="${c.id}" title="Modifier">✎</button>
      <button class="ccard-del" data-id="${c.id}" title="Supprimer">✕</button>
    ` : '';
    const highlightedText = escapeHtml(c.text).replace(
      BLANK_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
      `<mark class="blank-highlight">${BLANK_MARKER}</mark>`
    );
    row.innerHTML = `
      <span class="ccard-cat">${iconMap[c.cat]||'✦'}</span>
      <span class="ccard-text">${highlightedText}${c.custom ? '' : ' <span style=\"color:var(--muted);font-size:11px;\">· défaut</span>'}</span>
      <span class="ccard-pts">+${c.pts}</span>
      ${adminBtns}
    `;

    if(isAdminUnlocked()){
      row.querySelector('.ccard-del').addEventListener('click', () => {
        if(c.custom){
          roomRef.child('customCards/'+c.id).remove();
        } else {
          roomRef.child('disabledDefaults/'+c.id).set(true);
        }
      });

      row.querySelector('.ccard-edit').addEventListener('click', () => {
        openEditRow(row, c);
      });
    }

    wrap.appendChild(row);
  });
}

function openEditRow(row, c){
  // évite plusieurs formulaires ouverts à la fois
  const existing = document.getElementById('inline-edit-card');
  if(existing) existing.remove();

  const form = document.createElement('div');
  form.id = 'inline-edit-card';
  form.className = 'add-card-form';
  form.style.marginTop = '8px';
  form.innerHTML = `
    <textarea id="edit-text" maxlength="200" rows="3">${c.text}</textarea>
    <div class="points-row">
      <span>Points :</span>
      <input type="range" id="edit-points" min="5" max="50" step="5" value="${c.pts}">
      <span id="edit-points-display">${c.pts}</span>
    </div>
    <button class="btn-primary" id="confirm-edit">Enregistrer les modifications</button>
  `;
  row.insertAdjacentElement('afterend', form);

  $('#edit-points').addEventListener('input', e => {
    $('#edit-points-display').textContent = e.target.value;
  });

  $('#confirm-edit').addEventListener('click', () => {
    const newText = $('#edit-text').value.trim();
    const newPts = parseInt($('#edit-points').value, 10);
    if(!newText) return;

    if(c.custom){
      roomRef.child('customCards/'+c.id).update({ text:newText, pts:newPts });
    } else {
      // on désactive la carte par défaut et on la remplace par une version perso éditée
      roomRef.child('disabledDefaults/'+c.id).set(true);
      const key = db.ref('rooms/'+roomCode+'/customCards').push().key;
      roomRef.child('customCards/'+key).set({ cat:c.cat, text:newText, pts:newPts, by: me.name, ts: Date.now() });
    }
    form.remove();
  });
}

// ====== VUE HISTORIQUE ======
function setupHistoryView(){
  const btn = $('#btn-clear-card-history');
  if(!btn) return;
  btn.addEventListener('click', () => {
    if(!isAdminUnlocked()) return;
    const ok = confirm(
      "Vider TOUT l'historique des cartes jouées ?\n\nLes scores, les cartes/paliers et l'historique secret des paris « Jeu de société » ne sont PAS touchés."
    );
    if(!ok) return;
    roomRef.child('history').remove();
  });
}

function renderHistory(){
  const wrap = $('#history-list');
  wrap.innerHTML = '';

  const labelMap = { question:'💬 Question', defi:'🔥 Défi', gage:'😈 Cap ou pas', distance:'🔥 Défi', photo:'📸 T’as la date ?', battle:'⚔️ Battle', synchro:'💞 On est synchro !', soiree:'🌙 Soirée guidée', qdj:'💭 Une pensée par jour', coffre:'🧰 Coffre Surprise', plaisirs:'🌶️ Plaisirs Intimes' };
  const entries = state.history ? Object.values(state.history).sort((a,b)=> b.ts-a.ts).slice(0,50) : [];

  if(entries.length === 0){
    wrap.innerHTML = '<p class="empty-state">Aucune partie jouée pour l\'instant. Lancez-vous !</p>';
  }
  entries.forEach(h => {
    const row = document.createElement('div');
    row.className = 'hist-row';
    let ptsLabel, statusNote = '';
    if(h.cat === 'battle'){ ptsLabel = (h.osmose >= 0 ? '+' : '') + (h.osmose || 0) + ' 💗' + (h.pts ? ' · +' + h.pts + ' pts chacun' : ''); }
    else if(h.cat === 'synchro'){ ptsLabel = (h.pts < 0 ? '−' + Math.abs(h.pts) : '+' + h.pts) + ' chacun'; }
    else if(h.validated === 'skipped'){ ptsLabel = '⏭ 0'; statusNote = ' (passée)'; }
    else if(h.validated === 'penalty'){ ptsLabel = h.pts; statusNote = ' (limite de passes — pénalité acceptée)'; }
    else if(h.validated){ ptsLabel = (h.pts < 0 ? '' : '+') + h.pts; }
    else { ptsLabel = '0'; statusNote = ' (refusée)'; }
    // Défi Photo dont le gage n'a jamais été montré : on peut le dévoiler ici, en dev mod.
    const gageCache = isAdminUnlocked() && h.gageKey && state.photoGages && state.photoGages[h.gageKey];

    row.innerHTML = `
      <div class="hist-left">
        <span class="hist-who">${escapeHtml(h.who)}</span> — ${labelMap[h.cat]||'Carte'}${statusNote}<br>
        <span style="color:var(--muted); font-size:12.5px;">${escapeHtml(h.text)}</span>
        ${h.answer && h.cat === 'photo' ? `<br><span style="color:var(--muted-2); font-size:11.5px;">Réponse : ${escapeHtml(h.answer)}</span>` : ''}
        ${gageCache ? `<button class="hist-gage-reveal">🔒 Voir le gage qui n'a pas servi</button>
                       <div class="hist-gage-body" style="display:none;">🎯 ${escapeHtml(gageCache.gage)}</div>` : ''}
      </div>
      <div class="hist-pts">${ptsLabel}</div>
    `;

    if(gageCache){
      const btn = row.querySelector('.hist-gage-reveal');
      const body = row.querySelector('.hist-gage-body');
      btn.addEventListener('click', () => {
        const ouvert = body.style.display !== 'none';
        body.style.display = ouvert ? 'none' : 'block';
        btn.textContent = ouvert ? "🔒 Voir le gage qui n'a pas servi" : "🔓 Masquer le gage";
      });
    }
    wrap.appendChild(row);
  });

  // ---- Love Calendrier (30/11/2026) : les cartes découvertes par chacun, en toute transparence ----
  if(isAdminUnlocked() && typeof aventHistoriqueHTML === 'function'){
    const html = aventHistoriqueHTML();
    if(html){ const sec = document.createElement('div'); sec.innerHTML = html; wrap.appendChild(sec.firstChild); }
  }

  // ---- Cartes laissées de côté (25/11/2026) : pour comprendre ce qui n'a pas plu ----
  if(isAdminUnlocked()){
    const labelsCartes = { question:'💬 Question', defi:'🔥 Défi', gage:'😈 Cap ou pas', distance:'🔥 Défi' };
    const depuis = ts => {
      const m = Math.max(0, Math.round((Date.now() - (ts || Date.now())) / 60000));
      if(m < 60) return 'il y a ' + m + ' min';
      const h = Math.round(m / 60);
      if(h < 24) return 'il y a ' + h + ' h';
      const j = Math.round(h / 24);
      return 'il y a ' + j + ' jour' + (j > 1 ? 's' : '');
    };
    const quand = ts => { const d = new Date(ts); return d.toLocaleDateString('fr-FR', { day:'numeric', month:'short' }) + ' à ' + d.getHours() + 'h' + String(d.getMinutes()).padStart(2, '0'); };
    const enAttente = Object.values(state.pendingCards || {})
      .filter(p => p && p.by && p.status !== 'review' && labelsCartes[p.cat])
      .sort((x, y) => (x.ts || 0) - (y.ts || 0));
    const passees = Object.values(state.history || {})
      .filter(h => h && (h.validated === 'skipped' || h.validated === 'penalty'))
      .sort((x, y) => (y.ts || 0) - (x.ts || 0));
    if(enAttente.length || passees.length){
      const sec = document.createElement('div');
      sec.className = 'jds-hist-section';
      let html = `<h3 class="jds-hist-title">🙈 Cartes laissées de côté (${enAttente.length + passees.length})</h3>`;
      if(enAttente.length){
        html += '<div class="hist-cote-sous">⏳ Piochées, pas encore jouées</div>' + enAttente.map(p => `
          <div class="jds-hist-row hist-cote">
            <div class="hist-gage-owner">${escapeHtml(state.players[p.by] || '')} · ${labelsCartes[p.cat]}</div>
            <div class="jds-hist-gain">${escapeHtml(p.text || '')}</div>
            <div class="jds-hist-lose">Piochée ${depuis(p.ts)}${p.answer ? ' · réponse commencée' : ''}</div>
          </div>`).join('');
      }
      if(passees.length){
        html += '<div class="hist-cote-sous">⏭ Passées ou abandonnées</div>' + passees.map(h => `
          <div class="jds-hist-row hist-cote">
            <div class="hist-gage-owner">${escapeHtml(h.who || '')} · ${labelsCartes[h.cat] || 'Carte'}</div>
            <div class="jds-hist-gain">${escapeHtml(h.text || '')}</div>
            <div class="jds-hist-lose">${h.validated === 'penalty' ? 'Abandonnée avec pénalité (' + h.pts + ' pts)' : 'Passée'} le ${quand(h.ts)}</div>
          </div>`).join('');
      }
      sec.innerHTML = html;
      wrap.appendChild(sec);
    }
  }

  // ---- Gages de Défi Photo jamais révélés (admin, et seulement les miens) ----
  if(isAdminUnlocked() && state.photoGages){
    const tous = Object.entries(state.photoGages)
      .map(([k, g]) => ({...g, key: k}))
      .sort((a, b) => b.ts - a.ts);

    if(tous.length){
      const sec = document.createElement('div');
      sec.className = 'jds-hist-section';
      sec.innerHTML = `<h3 class="jds-hist-title">🔒 Gages de « T’as la date ? » jamais révélés (${tous.length})</h3>`;
      tous.forEach(g => {
        const d = new Date(g.ts);
        const dateStr = d.toLocaleDateString('fr-FR') + ' · ' + d.toLocaleTimeString('fr-FR', {hour:'2-digit', minute:'2-digit'});
        const autreId = g.author === 'p1' ? 'p2' : 'p1';
        const motif = g.motif === 'annule'
          ? 'Défi annulé avant d' + String.fromCharCode(39) + 'être joué'
          : g.motif === 'trouve'
            ? `${escapeHtml(state.players[autreId]||'')} a trouvé la bonne date, le gage n'a pas servi`
            : `${escapeHtml(state.players[autreId]||'')} a préféré perdre 25 points`;
        const signature = g.author === me.id
          ? 'Ton gage'
          : 'Gage de ' + escapeHtml(state.players[g.author] || '');
        const contexte = g.answer
          ? `Photo de ${PD_MONTHS[g.month]} ${g.year} — réponse donnée : ${escapeHtml(g.answer)}`
          : `Photo de ${PD_MONTHS[g.month]} ${g.year}`;
        const row = document.createElement('div');
        row.className = 'jds-hist-row';
        row.innerHTML = `
          <div class="hist-gage-owner">${signature}</div>
          <div>🎯 <span class="jds-hist-gain">${escapeHtml(g.gage)}</span></div>
          <div class="jds-hist-lose">${motif}</div>
          <div class="jds-hist-lose">${contexte}</div>
          <div class="jds-hist-date">${dateStr}</div>
          <button class="hist-gage-del" data-key="${g.key}">Oublier ce gage</button>
        `;
        row.querySelector('.hist-gage-del').addEventListener('click', () => {
          if(confirm('Supprimer définitivement ce gage de la liste ?')) roomRef.child('photoGages/' + g.key).remove();
        });
        sec.appendChild(row);
      });
      wrap.appendChild(sec);
    }
  }

  // ---- Historique secret des paris "Jeu de société" (admin uniquement) ----
  if(isAdminUnlocked() && state.jdsHistory){
    const jdsEntries = Object.values(state.jdsHistory).sort((a,b)=> b.ts - a.ts);
    if(jdsEntries.length){
      const sec = document.createElement('div');
      sec.className = 'jds-hist-section';
      sec.innerHTML = `<h3 class="jds-hist-title">♟️ Paris « Jeu de société » (secret)</h3>`;
      jdsEntries.forEach(h => {
        const d = new Date(h.ts);
        const dateStr = d.toLocaleDateString('fr-FR') + ' · ' + d.toLocaleTimeString('fr-FR', {hour:'2-digit', minute:'2-digit'});
        const row = document.createElement('div');
        row.className = 'jds-hist-row';
        row.innerHTML = `
          <div>🏆 <span class="jds-hist-win">${escapeHtml(h.winnerName)}</span> — <span class="jds-hist-gain">${escapeHtml(h.winnerGain)}</span></div>
          <div class="jds-hist-lose">💨 ${escapeHtml(h.loserName)} — ${escapeHtml(h.loserGain)}</div>
          <div class="jds-hist-date">${dateStr}</div>
        `;
        sec.appendChild(row);
      });
      wrap.appendChild(sec);
    }
  }
}

// ====== UTIL ======
function escapeHtml(str){
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}
