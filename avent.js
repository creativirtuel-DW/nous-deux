/**
 * Nous Deux — « Love Calendrier » (calendrier de l'Avent, 30/11/2026)
 * ====================================================================
 * Remplace la case « Je pense à toi » de l'accueil (jamais utilisée) du
 * 30 novembre au 31 décembre :
 *   · la case montre le jour en gros, le titre « Love Calendrier » ;
 *   · un appui lance une cinématique de Noël féerique… et coquine,
 *     puis la carte surprise du jour se retourne ;
 *   · une case déjà ouverte affiche directement sa carte.
 * Base : rooms/$room/avent/<pid>/<jour> = { ts, c: id de la carte tirée }.
 * Cartes : Love-Calendrier.xlsx → outils/import-avent.py → avent-data.js (en clair,
 * jamais publié) → chiffrées dans hot/contenu.nd (window.AVENT, secret.js).
 * Tirage : une carte que je n'ai pas encore eue, jamais la même que l'autre ce jour-là.
 * Au dos de la carte : 1 à 3 piments, puis elle se retourne.
 * « Mes cartes » / « Cartes reçues » (30/11/2026) : chaque carte gagnée est gardée ;
 * « Utiliser la carte » l'envoie à l'autre (etat 'envoyee'), qui la réalise puis
 * touche « Réalisé » ('realisee') ; le gagnant confirme ('confirmee', elle disparaît)
 * ou la renvoie (retour à 'envoyee'). Champ etat dans avent/<gagnant>/<jour>.
 * Test sans attendre : localStorage « nd_avent_test » = numéro du jour (1-24).
 */

const AVENT_DERNIER = 24;

const AVENT_PIMENTS = { 1: 'Tout en douceur', 2: 'Coquin', 3: 'Très HOT' };
// Tirage pondéré (30/11/2026) : faire monter la température, les cartes 🌶️🌶️ et 🌶️🌶️🌶️
// sortent bien plus souvent que les 🌶️.
const AVENT_POIDS = { 1: 1, 2: 4, 3: 5 };

// Banque de cartes : déchiffrée (window.AVENT) ou, en local, le fichier en clair.
function aventBanque(){ return window.AVENT || window.AVENT_CLAIR || []; }
function aventCharger(){
  if(aventBanque().length) return Promise.resolve();
  if(typeof secretAssurer !== 'function') return Promise.reject(new Error('contenu absent'));
  return secretAssurer('avent').then(() => { if(!aventBanque().length) throw new Error('cartes absentes'); });
}
function aventCase(pid, jour){
  const v = state && state.avent && state.avent[pid] && state.avent[pid][jour];
  return v && typeof v === 'object' ? v : (v ? { ts: v } : null);
}
// Carte déjà tirée pour ce jour, ou nouveau tirage au hasard.
function aventTirage(jour){
  const banque = aventBanque();
  const deja = aventCase(me.id, jour);
  if(deja && deja.c){ const c = banque.find(x => x.id === deja.c); if(c) return c; }
  // Tirage fixé à l'avance (01/12/2026, Love-Calendrier-tirage.xlsx) : la carte prévue ce jour-là.
  const prevu = (window.AVENT_TIRAGE || window.AVENT_TIRAGE_CLAIR || {})[me.id];
  const idPrevu = prevu && prevu[String(jour)];
  if(idPrevu){ const c = banque.find(x => x.id === idPrevu); if(c) return c; }
  const mes = Object.values((state.avent && state.avent[me.id]) || {}).map(v => v && v.c).filter(Boolean);
  const chezAutre = (aventCase(partnerId, jour) || {}).c;
  let pool = banque.filter(c => mes.indexOf(c.id) === -1 && c.id !== chezAutre);
  if(!pool.length) pool = banque.filter(c => c.id !== chezAutre);
  const total = pool.reduce((t, c) => t + (AVENT_POIDS[c.p] || 1), 0);
  let r = Math.random() * total;
  for(const c of pool){ r -= (AVENT_POIDS[c.p] || 1); if(r <= 0) return c; }
  return pool[pool.length - 1] || null;
}
// Rappel de 20 h 30 (01/12/2026) : le serveur doit savoir que la case du jour est ouverte.
// Envoyé à l'ouverture de la case, puis encore une fois par jour au lancement de l'appli (sécurité).
function aventSignalerOuverte(jour, force){
  if(typeof qdjWorker !== 'function' || !me || !me.id || !jour) return;
  const cle = 'nd_avent_signal_' + me.id + '_' + jour;
  try{ if(!force && localStorage.getItem(cle)) return; localStorage.setItem(cle, '1'); }catch(e){}
  qdjWorker({ action: 'avent-ouvert', jour: jour });
}

function aventTexte(x){
  return String(x || '').replace(/\{autre\}/g, (state.players && state.players[partnerId]) || 'Ton/ta partenaire');
}

// Jour à Paris : { mois, jour } (ou le jour de test).
function aventAujourdhui(){
  let test = null;
  try{ test = parseInt(localStorage.getItem('nd_avent_test') || '', 10); }catch(e){}
  if(test >= 1 && test <= 31) return { mois: 12, jour: test };
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return { mois: parseInt(p.month, 10), jour: parseInt(p.day, 10) };
}

// 'veille' (30/11), 'ouvert' (1-24/12), 'noel' (25-31/12) ou null (le reste de l'année).
function aventPeriode(){
  const d = aventAujourdhui();
  if(d.mois === 11 && d.jour === 30) return 'veille';
  if(d.mois === 12 && d.jour <= AVENT_DERNIER) return 'ouvert';
  if(d.mois === 12) return 'noel';
  if(d.mois === 1 && state && me && me.id && (aventCartes(me.id).length || aventCartes(partnerId).some(x => x.etat))) return 'noel';
  return null;
}

function aventOuverte(jour){
  return !!(state && state.avent && state.avent[me.id] && state.avent[me.id][jour]);
}

// ---------- la case de l'accueil ----------
function renderAvent(){
  const tuile = document.getElementById('av-tuile');
  const pt = document.getElementById('pt-tuile');
  if(!tuile || !state || !me || !me.id) return;
  const periode = aventPeriode();
  // Hors période, la case « Je pense à toi » reprend sa place.
  tuile.style.display = periode ? '' : 'none';
  if(pt) pt.style.display = periode ? 'none' : '';
  if(!periode) return;
  const d = aventAujourdhui();
  if(periode === 'ouvert' && aventCase(me.id, d.jour)) aventSignalerOuverte(d.jour);
  let chiffre, mois = 'décembre', etat, classe = '';
  if(periode === 'veille'){ chiffre = '30'; mois = 'novembre'; etat = '❤️ On y est presque !'; classe = 'av-verrou'; }
  else if(periode === 'noel'){ chiffre = d.mois === 1 ? '🎁' : String(d.jour); mois = d.mois === 1 ? 'janvier' : mois; etat = 'Mes cartes 🎄'; }
  else{
    chiffre = String(d.jour);
    const faite = aventOuverte(d.jour);
    etat = faite ? 'Ouverte ✓ · revoir' : 'Touche pour ouvrir ✨';
    classe = faite ? 'av-faite' : 'av-a-ouvrir';
  }
  const html = '<span class="av-neige"></span>'
    + '<span class="av-titre">Love Calendrier</span>'
    + '<span class="av-jour">' + chiffre + '</span>'
    + '<span class="av-mois">' + mois + '</span>'
    + '<span class="av-etat">' + etat + '</span>'
    + (aventATraiter() ? '<span class="av-pastille">' + aventATraiter() + '</span>' : '');
  if(tuile.innerHTML !== html) tuile.innerHTML = html;
  tuile.classList.toggle('av-a-ouvrir', classe === 'av-a-ouvrir');
  tuile.classList.toggle('av-faite', classe === 'av-faite');
  tuile.classList.toggle('av-verrou', classe === 'av-verrou');
  // Elle clignote pour sauter aux yeux tant qu'il y a quelque chose à attendre ou à ouvrir.
  tuile.classList.toggle('av-attire', classe === 'av-verrou' || classe === 'av-a-ouvrir' || aventATraiter() > 0);
  if(document.getElementById('av-page')) aventRenderPage();
}

// ---------- pop-up d'explication ----------
const AVENT_INTRO_LS = 'nousdeux_avent_intro_masquee';
let aventIntroVue = false;   // déjà montrée depuis l'ouverture de l'appli
function aventIntroMasquee(){ try{ return localStorage.getItem(AVENT_INTRO_LS) === '1'; }catch(e){ return false; } }
function aventIntro(suite){
  const el = document.createElement('div');
  el.id = 'av-intro';
  el.className = 'evt-popup av-intro';
  el.innerHTML = '<div class="evt-popup-carte" role="dialog" aria-label="Love Calendrier">'
    + '<div class="evt-popup-ic">🎄</div>'
    + '<h3>Love Calendrier</h3>'
    + '<p>Voici <b>VOTRE</b> calendrier de l’Avent de couple ! Chaque jour, vous allez découvrir une surprise que votre partenaire devra réaliser.</p>'
    + '<p>3 niveaux de cartes seront proposés (🌶️ à 🌶️🌶️🌶️), de façon aléatoire. Votre partenaire ne reçoit pas la même carte que vous.</p>'
    + '<p>Chaque carte sera stockée dans votre application, et vous serez libre de l’utiliser au moment de votre choix.</p>'
    + '<p class="av-intro-attention"><b>Attention !</b> Chaque case doit être ouverte le jour même : une case non ouverte est perdue. Et les cartes non utilisées seront perdues définitivement après le 25 décembre.</p>'
    + '<p class="av-intro-fin">Alors, prêts à (vous) découvrir avant Noël ?</p>'
    + '<label class="qdj-aide-case av-intro-case"><input type="checkbox" id="av-intro-masquer"> Ne plus afficher</label>'
    + '<button type="button" class="btn-primary" data-av-intro-ok>C’est parti ! 💝</button></div>';
  document.body.appendChild(el);
  el.querySelector('[data-av-intro-ok]').onclick = () => {
    if(el.querySelector('#av-intro-masquer').checked){ try{ localStorage.setItem(AVENT_INTRO_LS, '1'); }catch(e){} }
    el.remove();
    suite();
  };
}

function aventToucher(){
  if(!aventIntroVue && !aventIntroMasquee() && aventPeriode()){
    aventIntroVue = true;
    aventIntro(aventToucher);
    return;
  }
  const periode = aventPeriode();
  // Dev mod : aperçu de la cinématique comme si on était le 1er décembre (rien n'est enregistré).
  if(periode === 'veille' && typeof isAdminUnlocked === 'function' && isAdminUnlocked()){
    aventCharger().then(() => { const b = aventBanque(); aventCinematique(1, true, b[Math.floor(Math.random() * b.length)]); }).catch(() => {});
    return;
  }
  if(periode === 'veille'){
    // 30 novembre : la case est bloquée, elle se contente de trembler.
    const t = document.getElementById('av-tuile');
    if(t){ t.classList.remove('av-non'); void t.offsetWidth; t.classList.add('av-non'); }
    return;
  }
  if(periode === 'noel'){ aventOuvrirPage(); return; }
  if(periode !== 'ouvert') return;
  const jour = aventAujourdhui().jour;
  if(aventOuverte(jour)){ aventOuvrirPage(aventACConfirmer().length ? 'mes' : aventRecuesAFaire().length ? 'recues' : 'mes'); return; }
  aventCharger().then(() => {
    const carte = aventTirage(jour);
    if(!carte) return;
    const deja = aventCase(me.id, jour);
    // Mémorisée tout de suite : fermer l'appli pendant la cinématique ne fait pas perdre la case.
    if(!deja || deja.c !== carte.id){
      try{ roomRef.child('avent/' + me.id + '/' + jour).set({ ts: (deja && deja.ts) || Date.now(), c: carte.id }); }catch(e){}
      aventSignalerOuverte(jour, true);
    }
    if(deja && deja.c === carte.id) aventMontrerCarte(jour, false, carte);
    else aventCinematique(jour, false, carte);
  }).catch(() => {});
}

// ---------- la cinématique ----------
const AVENT_FLOTTANTS = ['💋', '🔥', '❤️', '🍒', '💋', '❤️'];

function aventCinematique(jour, apercu, carte){
  if(document.getElementById('av-cine')) return;
  const el = document.createElement('div');
  el.id = 'av-cine';
  el.className = 'av-cine';
  let neige = '';
  for(let i = 0; i < 46; i++){
    const t = 4 + Math.random() * 6;
    neige += '<i class="av-flocon" style="left:' + (Math.random() * 100).toFixed(1) + '%;width:' + (2 + Math.random() * 5).toFixed(1) + 'px;'
      + 'animation-duration:' + t.toFixed(1) + 's;animation-delay:-' + (Math.random() * t).toFixed(1) + 's;opacity:' + (0.35 + Math.random() * 0.6).toFixed(2) + '"></i>';
  }
  let etoiles = '';
  for(let i = 0; i < 26; i++){
    etoiles += '<i class="av-etoile" style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (Math.random() * 70).toFixed(1) + '%;'
      + 'animation-delay:' + (Math.random() * 2.4).toFixed(2) + 's"></i>';
  }
  let flottants = '';
  for(let i = 0; i < 9; i++){
    flottants += '<span class="av-flottant" style="left:' + (6 + Math.random() * 88).toFixed(1) + '%;font-size:' + (16 + Math.random() * 18).toFixed(0) + 'px;'
      + 'animation-delay:' + (0.6 + Math.random() * 3.2).toFixed(2) + 's">' + AVENT_FLOTTANTS[i % AVENT_FLOTTANTS.length] + '</span>';
  }
  let eclats = '';
  for(let i = 0; i < 18; i++){
    const a = (i / 18) * Math.PI * 2, r = 120 + Math.random() * 90;
    eclats += '<span class="av-eclat" style="--x:' + (Math.cos(a) * r).toFixed(0) + 'px;--y:' + (Math.sin(a) * r).toFixed(0) + 'px;'
      + 'animation-delay:' + (Math.random() * 0.15).toFixed(2) + 's">' + (i % 3 === 0 ? '💋' : i % 3 === 1 ? '✨' : '❤️') + '</span>';
  }
  el.innerHTML = '<div class="av-ciel"></div>' + etoiles + neige
    + '<div class="av-gui">🌿<span>💋</span></div>'
    + flottants
    + '<div class="av-phrase av-phrase-1">Cette nuit, les lutins<br>sont passés par chez vous…</div>'
    + '<div class="av-phrase av-phrase-2">…et ils n’ont pas apporté<br><b>que des jouets sages</b> 😏</div>'
    + '<div class="av-scene">'
    +   '<div class="av-halo"></div><div class="av-rayons"></div><div class="av-colonne"></div><div class="av-flash"></div>'
    +   '<div class="av-cadeau"><div class="av-couvercle"><span class="av-noeud"></span></div><div class="av-boite"><span class="av-jour-boite">' + jour + '</span></div></div>'
    +   eclats
    + '</div>'
    + '<button type="button" class="av-passer" data-av-passer>Passer ›</button>';
  document.body.appendChild(el);
  const montrer = () => { aventMontrerCarte(jour, true, carte); const v = document.getElementById('av-carte-voile'); if(v && apercu) v.dataset.apercu = '1'; };
  const minuteur = setTimeout(montrer, 6600);
  el.querySelector('[data-av-passer]').onclick = () => { clearTimeout(minuteur); montrer(); };
}

// ---------- la carte surprise ----------
// Après la cinématique : le dos (piments) d'abord, puis la carte se retourne.
// « Revoir » une case déjà ouverte : la face directement.
function aventMontrerCarte(jour, apresCine, c){
  const cine = document.getElementById('av-cine');
  const vieux = document.getElementById('av-carte-voile');
  if(vieux) vieux.remove();
  if(!c) return;
  const n = c.p || 1;
  const el = document.createElement('div');
  el.id = 'av-carte-voile';
  el.className = 'av-carte-voile' + (apresCine ? ' av-apres-cine' : '');
  el.innerHTML = '<div class="av-carte-scene">'
    + '<div class="av-carte av-dos av-p' + n + '"' + (apresCine ? '' : ' hidden') + '>'
    +   '<div class="av-dos-motif"></div>'
    +   '<div class="av-dos-titre">Love Calendrier</div>'
    +   '<div class="av-dos-piments">' + Array.from({ length: n }, (_, i) => '<span style="animation-delay:' + (0.35 + i * 0.35).toFixed(2) + 's">🌶️</span>').join('') + '</div>'
    +   '<div class="av-dos-niveau">' + AVENT_PIMENTS[n] + '</div>'
    +   '<div class="av-dos-date">' + jour + ' décembre</div>'
    + '</div>'
    + '<div class="av-carte av-face"' + (apresCine ? ' hidden' : '') + '>'
    +   '<div class="av-carte-tete"><span>' + '🌶️'.repeat(n) + '</span><b>' + jour + ' décembre</b></div>'
    +   '<div class="av-carte-ic">' + escapeHtml(c.ic || '🎁') + '</div>'
    +   '<h3>' + escapeHtml(c.t) + '</h3>'
    +   '<p>' + escapeHtml(aventTexte(c.x)) + '</p>'
    +   '<button type="button" class="btn-primary" data-av-fermer>Ranger dans mes cartes 💝</button>'
    +   '<p class="av-carte-aide">Tu pourras l’utiliser quand tu veux : ' + escapeHtml((state.players && state.players[partnerId]) || 'ton/ta partenaire') + ' recevra alors la carte.</p>'
    + '</div></div>';
  document.body.appendChild(el);
  if(cine){ cine.classList.add('av-cine-sort'); setTimeout(() => cine.remove(), 600); }
  if(apresCine){
    // Les piments apparaissent un à un, puis la carte se retourne (demi-tour en deux temps).
    const dos = el.querySelector('.av-dos'), face = el.querySelector('.av-face');
    setTimeout(() => {
      dos.classList.add('av-ferme');
      setTimeout(() => { dos.hidden = true; face.hidden = false; face.classList.add('av-ouvre'); }, 380);
    }, 1600 + 350 * n);
  }
  el.querySelector('[data-av-fermer]').onclick = () => {
    el.classList.add('av-sort'); setTimeout(() => el.remove(), 300);
    if(typeof render === 'function') render();
    if(!el.dataset.apercu) aventOuvrirPage('mes');
  };
}

// ---------- « Mes cartes » et « Cartes reçues » ----------
// Cartes gagnées par pid (hors confirmées), les plus récentes d'abord.
// Après le 25 décembre, une carte jamais utilisée est perdue (elle n'apparaît plus).
function aventApresNoel(){
  const d = aventAujourdhui();
  return (d.mois === 12 && d.jour > 25) || d.mois === 1;
}
function aventCartes(pid){
  const l = [];
  const perdues = aventApresNoel();
  Object.entries((state && state.avent && state.avent[pid]) || {}).forEach(([jour, v]) => {
    if(v && typeof v === 'object' && v.c && v.etat !== 'confirmee' && !(perdues && !v.etat)) l.push(Object.assign({ jour: +jour }, v));
  });
  return l.sort((a, b) => b.jour - a.jour);
}
function aventRecuesAFaire(){ return aventCartes(partnerId).filter(x => x.etat === 'envoyee'); }
function aventACConfirmer(){ return aventCartes(me.id).filter(x => x.etat === 'realisee'); }
function aventATraiter(){ return aventRecuesAFaire().length + aventACConfirmer().length; }

let aventOnglet = 'mes';
function aventOuvrirPage(onglet){
  if(onglet) aventOnglet = onglet;
  aventCharger().then(() => {
    let el = document.getElementById('av-page');
    if(!el){ el = document.createElement('div'); el.id = 'av-page'; el.className = 'av-page'; document.body.appendChild(el); }
    aventRenderPage();
  }).catch(() => {});
}
function aventFermerPage(){ const el = document.getElementById('av-page'); if(el) el.remove(); }

function aventCarteHTML(v, chezMoi){
  const c = aventBanque().find(x => x.id === v.c);
  if(!c) return '';
  const nomAutre = escapeHtml((state.players && state.players[partnerId]) || 'ton/ta partenaire');
  // Le texte est écrit pour le gagnant : {autre} = celui/celle qui réalise.
  const texte = String(c.x || '').replace(/\{autre\}/g, chezMoi ? ((state.players && state.players[partnerId]) || 'Ton/ta partenaire') : (me.name || 'Toi'));
  let pied = '';
  if(chezMoi){
    if(!v.etat) pied = '<button type="button" class="btn-primary av-btn" data-av-utiliser="' + v.jour + '">Utiliser la carte</button>';
    else if(v.etat === 'envoyee') pied = '<div class="av-statut">⏳ Envoyée à ' + nomAutre + (v.renvois ? ' · renvoyée ' + v.renvois + ' fois' : '') + ' : en attente de réalisation</div>';
    else if(v.etat === 'realisee') pied = aventReponseHTML(v, nomAutre) + '<div class="av-statut av-statut-vif">' + nomAutre + ' dit l’avoir réalisée !</div>'
      + '<div class="av-btns"><button type="button" class="btn-primary av-btn" data-av-confirmer="' + v.jour + '">✅ Confirmer</button>'
      + '<button type="button" class="btn-ghost av-btn" data-av-renvoyer="' + v.jour + '">↩️ Renvoyer la carte</button></div>';
  }else{
    if(v.etat === 'envoyee') pied = (v.renvois ? '<div class="av-statut av-statut-vif">↩️ ' + nomAutre + ' te l’a renvoyée : pas encore réalisée à son goût !</div>' : '')
      + '<label class="av-rep-label" for="av-rep-' + v.jour + '">💬 Ta réponse à ' + nomAutre + ' <small>(facultatif)</small></label>'
      + '<textarea class="av-rep-champ" id="av-rep-' + v.jour + '" data-av-rep="' + v.jour + '" rows="3" maxlength="1000" placeholder="Écris-lui ici ta réponse…">' + escapeHtml(v.reponse || '') + '</textarea>'
      + '<button type="button" class="btn-primary av-btn" data-av-realise="' + v.jour + '">C’est réalisé ✓</button>';
    else if(v.etat === 'realisee') pied = aventReponseHTML(v, 'Ta réponse', true) + '<div class="av-statut">⏳ En attente de la confirmation de ' + nomAutre + '</div>';
  }
  const aFaire = (chezMoi && v.etat === 'realisee') || (!chezMoi && v.etat === 'envoyee');
  return '<div class="av-mini' + (aFaire ? ' av-mini-afaire' : '') + '">'
    + '<div class="av-mini-tete"><span>' + '🌶️'.repeat(c.p || 1) + '</span><b>' + v.jour + ' déc.</b></div>'
    + '<div class="av-mini-corps"><span class="av-mini-ic">' + escapeHtml(c.ic || '🎁') + '</span>'
    + '<div>' + (chezMoi ? '' : '<div class="av-mini-de">Carte gagnée par ' + nomAutre + ' · à toi de la réaliser</div>') + '<h4>' + escapeHtml(c.t) + '</h4><p>' + escapeHtml(chezMoi ? texte : '« ' + texte + ' »') + '</p></div></div>'
    + pied + '</div>';
}

// Réponse écrite (01/12/2026) : bulle affichée sous la carte.
function aventReponseHTML(v, qui, moi){
  if(!v.reponse) return '';
  return '<div class="av-rep-bulle' + (moi ? ' av-rep-moi' : '') + '"><b>' + (moi ? qui : '💬 Réponse de ' + qui) + '</b>'
    + escapeHtml(v.reponse).replace(/\n/g, '<br>') + '</div>';
}

function aventRenderPage(){
  const el = document.getElementById('av-page');
  if(!el || !state || !me) return;
  const nomAutre = escapeHtml((state.players && state.players[partnerId]) || 'ton/ta partenaire');
  const mes = aventCartes(me.id);
  const recues = aventCartes(partnerId).filter(x => x.etat === 'envoyee' || x.etat === 'realisee');
  const nMes = aventACConfirmer().length, nRecues = aventRecuesAFaire().length;
  const pastille = n => n ? '<span class="av-onglet-n">' + n + '</span>' : '';
  const liste = aventOnglet === 'mes'
    ? (mes.length ? mes.map(v => aventCarteHTML(v, true)).join('') : '<p class="empty-state">' + (aventApresNoel() ? 'Plus de carte à utiliser : celles qui n’ont pas servi avant le 26 décembre sont perdues.' : 'Ouvre les cases du calendrier pour gagner des cartes : elles s’affichent ici, à utiliser quand tu veux.') + '</p>')
    : (recues.length ? recues.map(v => aventCarteHTML(v, false)).join('') : '<p class="empty-state">Aucune carte reçue pour l’instant. Quand ' + nomAutre + ' utilisera une de ses cartes, elle arrivera ici.</p>');
  const html = '<div class="av-page-corps">'
    + '<button type="button" class="qdj-fermer" aria-label="Fermer" data-av-page-fermer>✕</button>'
    + '<div class="av-page-titre">Love Calendrier</div>'
    + '<div class="av-onglets">'
    + '<button type="button" class="av-onglet' + (aventOnglet === 'mes' ? ' actif' : '') + '" data-av-onglet="mes">Mes cartes' + pastille(nMes) + '</button>'
    + '<button type="button" class="av-onglet' + (aventOnglet === 'recues' ? ' actif' : '') + '" data-av-onglet="recues">Cartes reçues' + pastille(nRecues) + '</button>'
    + '</div>'
    + '<p class="av-page-aide">' + (aventOnglet === 'mes'
        ? 'Utilise une carte au moment de ton choix : ' + nomAutre + ' la reçoit et doit la réaliser. <b>Les cartes non utilisées sont perdues après le 25 décembre.</b>'
        : 'Les cartes que ' + nomAutre + ' a utilisées : réalise l’action, puis touche « C’est réalisé ».') + '</p>'
    + liste + '</div>';
  if(el.innerHTML === html) return;
  const saisies = {};
  let focus = null, sel = null;
  el.querySelectorAll('[data-av-rep]').forEach(t => {
    saisies[t.dataset.avRep] = t.value;
    if(document.activeElement === t){ focus = t.dataset.avRep; sel = [t.selectionStart, t.selectionEnd]; }
  });
  const haut = el.scrollTop;
  el.innerHTML = html;
  el.querySelectorAll('[data-av-rep]').forEach(t => {
    if(saisies[t.dataset.avRep] !== undefined) t.value = saisies[t.dataset.avRep];
    if(focus === t.dataset.avRep){ t.focus(); try{ t.setSelectionRange(sel[0], sel[1]); }catch(e){} }
  });
  el.scrollTop = haut;
}

function aventMaj(pid, jour, champs){ roomRef.child('avent/' + pid + '/' + jour).update(champs); }

// ---------- historique du dev mod : transparence entre les deux ----------
// Toutes les cartes découvertes, jouées ou non, côte à côte, avec le total par piments.
function aventHistoriqueHTML(){
  const avent = (state && state.avent) || {};
  const jours = new Set();
  ['p1', 'p2'].forEach(pid => Object.keys(avent[pid] || {}).forEach(j => jours.add(+j)));
  if(!jours.size) return '';
  if(!aventBanque().length) return '<div class="jds-hist-section"><h3 class="jds-hist-title">🎄 Love Calendrier — cartes découvertes</h3>'
    + '<button type="button" class="btn-ghost" data-av-histo-charger>Afficher les cartes (contenu chiffré)</button></div>';
  const nom = pid => escapeHtml((state.players && state.players[pid]) || pid);
  const etats = { envoyee: '🎁 utilisée, à réaliser', realisee: '✨ réalisée, à confirmer', confirmee: '✅ réalisée et confirmée' };
  const cellule = (pid, j) => {
    const v = aventCase(pid, j);
    if(!v) return '<td class="av-h-vide">—</td>';
    const c = aventBanque().find(x => x.id === v.c);
    if(!c) return '<td class="av-h-vide">?</td>';
    const perdue = !v.etat && aventApresNoel();
    return '<td><span class="av-h-p">' + '🌶️'.repeat(c.p || 1) + '</span> ' + escapeHtml(c.ic || '') + ' <b>' + escapeHtml(c.t) + '</b>'
      + '<small>' + (perdue ? '❌ perdue (pas utilisée)' : etats[v.etat] || '🗂️ gardée, pas encore utilisée') + (v.renvois ? ' · renvoyée ' + v.renvois + '×' : '') + '</small>'
      + (v.reponse ? '<small>💬 « ' + escapeHtml(v.reponse) + ' »</small>' : '') + '</td>';
  };
  const bilan = pid => {
    const n = { 1: 0, 2: 0, 3: 0 };
    Object.values(avent[pid] || {}).forEach(v => { const c = v && aventBanque().find(x => x.id === v.c); if(c) n[c.p || 1]++; });
    return '<b>' + nom(pid) + '</b> : ' + n[1] + '× 🌶️ · ' + n[2] + '× 🌶️🌶️ · ' + n[3] + '× 🌶️🌶️🌶️';
  };
  return '<div class="jds-hist-section"><h3 class="jds-hist-title">🎄 Love Calendrier — cartes découvertes</h3>'
    + '<p class="av-h-bilan">' + bilan('p1') + '<br>' + bilan('p2') + '</p>'
    + '<table class="av-h-table"><thead><tr><th>Jour</th><th>' + nom('p1') + '</th><th>' + nom('p2') + '</th></tr></thead><tbody>'
    + [...jours].sort((a, b) => b - a).map(j => '<tr><td class="av-h-jour">' + j + ' déc.</td>' + cellule('p1', j) + cellule('p2', j) + '</tr>').join('')
    + '</tbody></table></div>';
}

document.addEventListener('click', e => {
  if(!e.target.closest) return;
  if(e.target.closest('#av-tuile')){ aventToucher(); return; }
  if(e.target.closest('[data-av-histo-charger]')){ aventCharger().then(() => { if(typeof renderHistory === 'function') renderHistory(); }).catch(() => {}); return; }
  const b = e.target.closest('[data-av-onglet],[data-av-page-fermer],[data-av-utiliser],[data-av-realise],[data-av-confirmer],[data-av-renvoyer]');
  if(!b) return;
  const nom = me.name || '';
  if(b.dataset.avPageFermer !== undefined){ aventFermerPage(); return; }
  if(b.dataset.avOnglet){ aventOnglet = b.dataset.avOnglet; aventRenderPage(); return; }
  if(b.dataset.avUtiliser){
    aventMaj(me.id, b.dataset.avUtiliser, { etat: 'envoyee', envoi: Date.now() });
    if(typeof notifyPartner === 'function') notifyPartner('🎁 ' + nom + ' utilise une carte !', nom + ' a joué une carte du Love Calendrier : découvre-la et réalise-la !', 'avent');
  }else if(b.dataset.avRealise){
    const champ = document.querySelector('[data-av-rep="' + b.dataset.avRealise + '"]');
    const reponse = champ ? champ.value.trim().slice(0, 1000) : '';
    aventMaj(partnerId, b.dataset.avRealise, Object.assign({ etat: 'realisee', realise: Date.now() }, reponse ? { reponse } : {}));
    if(typeof notifyPartner === 'function') notifyPartner('✨ Carte réalisée ?', reponse
      ? nom + ' a réalisé ta carte du Love Calendrier et t’a écrit une réponse : viens la lire !'
      : nom + ' dit avoir réalisé ta carte du Love Calendrier : confirme-le !', 'avent-confirmer');
  }else if(b.dataset.avConfirmer){
    aventMaj(me.id, b.dataset.avConfirmer, { etat: 'confirmee', confirme: Date.now() });
    if(typeof notifyPartner === 'function') notifyPartner('💝 Carte validée', nom + ' a confirmé : la carte est réalisée. Merci !', 'avent');
  }else if(b.dataset.avRenvoyer){
    const v = aventCase(me.id, b.dataset.avRenvoyer) || {};
    aventMaj(me.id, b.dataset.avRenvoyer, { etat: 'envoyee', renvois: (v.renvois || 0) + 1 });
    if(typeof notifyPartner === 'function') notifyPartner('↩️ Carte renvoyée', nom + ' trouve que ta carte du Love Calendrier n’est pas encore réalisée… À toi de jouer !', 'avent');
  }
  aventRenderPage();
});
