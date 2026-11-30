/**
 * Nous Deux — « Love Calendrier » (calendrier de l'Avent, 30/11/2026)
 * ====================================================================
 * Remplace la case « Je pense à toi » de l'accueil (jamais utilisée) du
 * 30 novembre au 31 décembre :
 *   · la case montre le jour en gros, le titre « Love Calendrier » ;
 *   · un appui lance une cinématique de Noël féerique… et coquine,
 *     puis la carte surprise du jour se retourne ;
 *   · une case déjà ouverte affiche directement sa carte.
 * Base : rooms/$room/avent/<pid>/<jour> = horodatage d'ouverture (chacun ouvre
 * sa propre case).
 * Contenu des cartes : AVENT_CARTES (provisoire, à écrire ensemble).
 * Test sans attendre : localStorage « nd_avent_test » = numéro du jour (1-24).
 */

const AVENT_DERNIER = 24;

// ⚠️ PROVISOIRE : les vraies surprises seront écrites ensemble.
const AVENT_CARTES = {};
function aventCarte(jour){
  return AVENT_CARTES[jour] || {
    ic: '🎁',
    titre: 'Surprise du jour ' + jour,
    texte: 'Ici s’affichera la surprise du jour : une action, un petit cadeau ou une attention… (contenu à venir)'
  };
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
  let chiffre, mois = 'décembre', etat, classe = '';
  if(periode === 'veille'){ chiffre = '30'; mois = 'novembre'; etat = '❤️ On y est presque !'; classe = 'av-verrou'; }
  else if(periode === 'noel'){ chiffre = '25'; etat = 'Joyeux Noël ! 🎄'; }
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
    + '<span class="av-etat">' + etat + '</span>';
  if(tuile.innerHTML !== html) tuile.innerHTML = html;
  tuile.classList.toggle('av-a-ouvrir', classe === 'av-a-ouvrir');
  tuile.classList.toggle('av-faite', classe === 'av-faite');
  tuile.classList.toggle('av-verrou', classe === 'av-verrou');
  // Elle clignote pour sauter aux yeux tant qu'il y a quelque chose à attendre ou à ouvrir.
  tuile.classList.toggle('av-attire', classe === 'av-verrou' || classe === 'av-a-ouvrir');
}

function aventToucher(){
  const periode = aventPeriode();
  // Dev mod : aperçu de la cinématique comme si on était le 1er décembre (rien n'est enregistré).
  if(periode === 'veille' && typeof isAdminUnlocked === 'function' && isAdminUnlocked()){ aventCinematique(1, true); return; }
  if(periode === 'veille'){
    // 30 novembre : la case est bloquée, elle se contente de trembler.
    const t = document.getElementById('av-tuile');
    if(t){ t.classList.remove('av-non'); void t.offsetWidth; t.classList.add('av-non'); }
    return;
  }
  if(periode !== 'ouvert') return;
  const jour = aventAujourdhui().jour;
  if(aventOuverte(jour)){ aventMontrerCarte(jour, false); return; }
  aventCinematique(jour);
}

// ---------- la cinématique ----------
const AVENT_FLOTTANTS = ['💋', '🔥', '❤️', '🍒', '💋', '❤️'];

function aventCinematique(jour, apercu){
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
  // Mémorisée tout de suite : fermer l'appli pendant la cinématique ne fait pas perdre la case.
  if(!apercu){ try{ roomRef.child('avent/' + me.id + '/' + jour).set(Date.now()); }catch(e){} }
  const minuteur = setTimeout(() => aventMontrerCarte(jour, true), 6600);
  el.querySelector('[data-av-passer]').onclick = () => { clearTimeout(minuteur); aventMontrerCarte(jour, true); };
}

// ---------- la carte surprise ----------
function aventMontrerCarte(jour, apresCine){
  const cine = document.getElementById('av-cine');
  const vieux = document.getElementById('av-carte-voile');
  if(vieux) vieux.remove();
  const c = aventCarte(jour);
  const el = document.createElement('div');
  el.id = 'av-carte-voile';
  el.className = 'av-carte-voile' + (apresCine ? ' av-apres-cine' : '');
  el.innerHTML = '<div class="av-carte-scene"><div class="av-carte">'
    + '<div class="av-carte-tete"><span>Love Calendrier</span><b>' + jour + ' décembre</b></div>'
    + '<div class="av-carte-ic">' + c.ic + '</div>'
    + '<h3>' + escapeHtml(c.titre) + '</h3>'
    + '<p>' + escapeHtml(c.texte) + '</p>'
    + '<button type="button" class="btn-primary" data-av-fermer>Merci 💝</button>'
    + '</div></div>';
  document.body.appendChild(el);
  if(cine){ cine.classList.add('av-cine-sort'); setTimeout(() => cine.remove(), 600); }
  el.querySelector('[data-av-fermer]').onclick = () => { el.classList.add('av-sort'); setTimeout(() => el.remove(), 300); if(typeof render === 'function') render(); };
}

document.addEventListener('click', e => {
  if(e.target.closest && e.target.closest('#av-tuile')) aventToucher();
});
