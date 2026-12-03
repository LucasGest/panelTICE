import { db, auth, configured } from "/js/firebase.js";
import { collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot, query, orderBy, limit, serverTimestamp, writeBatch, increment } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-firestore.js";
import { signInWithEmailAndPassword, sendPasswordResetEmail, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.3.0/firebase-auth.js";
import { TYPES, OS, ETATS, TCAT, URG, TSTAT, JCAT, CSTAT, PRIO, esc, $, today, fmtD, fmtDT, pill, opts, mopts, toast, plain } from "/js/common.js";
import { SEED } from "/js/seed.js";
import { SFAM, STOCK_DEFAUT } from "/js/stock.js";

const S={phase:"loading",error:"",user:null,stale:false,
  parc:[],journal:[],tickets:[],chantiers:[],stock:[],prets:[],loaded:{},
  f:{parc:{q:"",salle:"",type:"",os:"",etat:"",suivi:""},stock:{q:""},prets:{statut:"cours"},journal:{q:"",cat:"",salle:""},tickets:{q:"",statut:"actifs"}}};
let unsubs=[];

/* ---------- Accès aux données ---------- */
const ref=(c,id)=>doc(db,c,id);
const slug=s=>String(s).trim().toLowerCase().replace(/[^a-z0-9_\-.~]/g,"-").replace(/^\.+$/,"x").slice(0,150)||("x"+Date.now());
const salles=()=>[...new Set([...S.parc.map(p=>p.salle),...S.tickets.map(t=>t.salle)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,"fr",{numeric:true}));
function errMsg(e){const c=e&&e.code;if(c==="permission-denied")return"Action refusée : ce compte n'est pas administrateur.";if(c==="resource-exhausted")return"Quota Firebase atteint, réessaie plus tard.";if(c==="unavailable")return"Hors ligne : la modification sera envoyée au retour du réseau.";return"Échec de l'enregistrement, réessaie."}
async function write(fn,okMsg){try{await fn();if(okMsg)toast(okMsg);return true}catch(e){console.error(e);toast(errMsg(e));return false}}
// Neutralise les formules (=, +, -, @) venant de saisies publiques : protection contre l'injection CSV dans Excel
const csvCell=v=>{v=String(v??"");if(/^[=+\-@\t\r]/.test(v))v="'"+v;return /[;"\n]/.test(v)?`"${v.replace(/"/g,'""')}"`:v};
function download(name,text,type){const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},500)}
function csv(name,rows,cols){download(`${name}-${today()}.csv`,"﻿"+[cols.map(c=>c[1]).join(";"),...rows.map(r=>cols.map(c=>csvCell(r[c[0]])).join(";"))].join("\n"),"text/csv;charset=utf-8");toast(`${rows.length} lignes exportées`)}
function backup(){const data={exportedAt:new Date().toISOString()};for(const k of ["parc","journal","tickets","chantiers","stock","prets"])data[k]=S[k];download(`sauvegarde-panel-tice-${today()}.json`,JSON.stringify(data,null,2),"application/json");toast("Sauvegarde téléchargée")}

/* ---------- Icônes ---------- */
const I={
 tableau:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
 parc:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
 journal:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4h12a4 4 0 0 1 4 4v12H8a4 4 0 0 1-4-4z"/><path d="M8 9h8M8 13h6"/></svg>',
 signalements:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
 chantiers:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
 reserve:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/></svg>',
 prets:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 7h11l-3-3M17 17H6l3 3"/></svg>'
};

/* ---------- Routage ---------- */
const VIEWS={tableau:"Tableau de bord",parc:"Parc",journal:"Journal de bord",signalements:"Signalements",chantiers:"Chantiers",reserve:"Réserve",prets:"Prêts"};
const view=()=>{const h=location.hash.slice(1);return VIEWS[h]?h:"tableau"};
const go=v=>{if(location.hash.slice(1)===v)render();else location.hash=v};
window.addEventListener("hashchange",render);

/* ---------- Rendu ---------- */
function render(){
  const root=$("#root");
  if(S.phase==="loading"){root.innerHTML='<div style="padding:40px" class="muted">Chargement…</div>';return}
  if(S.phase==="config"){root.innerHTML='<div class="login"><div class="card"><h3>Configuration requise</h3><p class="muted">Renseigne la configuration de ton projet Firebase dans <span class="mono">js/firebase.js</span>, puis redéploie.</p></div></div>';return}
  if(S.phase==="login"||S.phase==="denied"){root.innerHTML=loginView();return}
  const v=view(),open=S.tickets.filter(t=>t.statut!=="resolu").length,retard=pretsRetard().length;
  const nav=Object.entries(VIEWS).map(([k,l])=>`<a class="nav${k===v?" on":""}" href="#${k}">${I[k]}${l}${k==="signalements"&&open?`<span class="badge">${open}</span>`:""}${k==="prets"&&retard?`<span class="badge">${retard}</span>`:""}</a>`).join("");
  const body={tableau:dashView,parc:parcView,journal:journalView,signalements:ticketsView,chantiers:chantiersView,reserve:stockView,prets:pretsView}[v]();
  root.innerHTML=`<div class="app"><aside><div class="brand"><b>Panel TICE</b><span>Collège Anne Frank · Lambersart</span></div>${nav}
   <div class="sidefoot">Lucas GEST, AED TICE<br><a href="/" target="_blank" style="color:inherit">Page de signalement ↗</a><br><a data-a="importAll" style="color:inherit;cursor:pointer">Importer une mise à jour</a><br><a data-a="backup" style="color:inherit;cursor:pointer">Sauvegarde JSON</a> · <a data-a="logout" style="color:inherit;cursor:pointer">Déconnexion</a></div></aside>
   <main>${S.stale?'<div class="banner">Connexion lente : les données ne sont peut-être pas à jour…</div>':""}${body}</main></div>`;
}
function head(t,sub,actions=""){return `<div class="head"><div><h1>${t}</h1>${sub?`<div class="sub">${sub}</div>`:""}</div><div class="row">${actions}</div></div>`}
function loginView(){return `<div class="login"><div class="pubhead"><div class="logo">TICE</div><div><h1 style="font-size:20px">Panel TICE</h1><div class="sub">Espace réservé au référent</div></div></div>
 <div class="card">${S.phase==="denied"?`<div class="banner">Le compte <b>${esc(S.user?.email)}</b> n'est pas administrateur. Ajoute son UID dans la collection <span class="mono">admins</span> (voir README).<div class="mono tiny" style="margin-top:6px;user-select:all">${esc(S.user?.uid)}</div></div><button class="btn" data-a="logout">Changer de compte</button>`:
 `<form id="login"><div class="f" style="margin-bottom:10px"><label>E-mail</label><input name="email" type="email" required autocomplete="username"></div><div class="f"><label>Mot de passe</label><input name="password" type="password" required autocomplete="current-password"></div><div class="err" id="lerr"></div><div class="mfoot"><button type="button" class="btn sm" data-a="reset">Mot de passe oublié</button><button class="btn primary" type="submit">Se connecter</button></div></form>`}</div></div>`}

/* ----- Tableau de bord ----- */
function prog(c){const t=c.taches||[];const d=t.filter(x=>x.done).length;return{n:t.length,d,pct:t.length?Math.round(d/t.length*100):0}}
function dashView(){
  const pcs=S.parc.filter(p=>p.type==="PC"||p.type==="Portable");
  const w11=pcs.filter(p=>p.os==="Windows 11").length,pct=pcs.length?Math.round(w11/pcs.length*100):0;
  const panne=S.parc.filter(p=>p.etat==="panne"||p.etat==="hs").length;
  const open=S.tickets.filter(t=>t.statut!=="resolu"),urg=open.filter(t=>t.urgence==="urgente").length;
  const act=S.chantiers.filter(c=>c.statut!=="termine");
  const ord={urgente:0,normale:1,faible:2};
  const openSorted=[...open].sort((a,b)=>(ord[a.urgence]??1)-(ord[b.urgence]??1)||String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,6);
  const bySalle={};for(const p of pcs){const s=p.salle||"Sans salle";(bySalle[s]??={n:0,w:0,k:0});bySalle[s].n++;if(p.os==="Windows 11")bySalle[s].w++;if(p.etat==="panne"||p.etat==="hs")bySalle[s].k++}
  const sk=Object.keys(bySalle).sort((a,b)=>a.localeCompare(b,"fr",{numeric:true}));
  const empty=S.loaded.all&&!S.parc.length&&!S.journal.length&&!S.chantiers.length;
  const d=new Date().toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"});
  return head("Tableau de bord",d.charAt(0).toUpperCase()+d.slice(1),`<button class="btn" data-a="newJournal">+ Journal</button><button class="btn primary" data-a="newTicket">+ Signalement</button>`)+
  (empty?`<div class="card" style="margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><div><b>Base vide.</b> <span class="muted">Charger les chantiers en cours, tes 2 postes connus et l'entrée du 12 novembre (salle 211) ?</span></div><button class="btn primary" data-a="seed">Charger les données de départ</button></div>`:"")+
  `<div class="kpis">
    <div class="kpi" data-go="signalements"><div class="l">Signalements ouverts</div><div class="v">${open.length}</div><div class="h">${urg?`<span style="color:var(--red)">${urg} urgent${urg>1?"s":""}</span>`:"aucun urgent"}</div></div>
    <div class="kpi" data-go="parc"><div class="l">Matériel en panne / HS</div><div class="v">${panne}</div><div class="h">sur ${S.parc.length} équipements</div></div>
    <div class="kpi" data-go="parc"><div class="l">Passage Windows 11</div><div class="v">${pct}<span style="font-size:18px">%</span></div><div class="bar" style="margin-top:6px"><i style="width:${pct}%"></i></div><div class="h" style="margin-top:4px">${w11} / ${pcs.length} postes</div></div>
    <div class="kpi" data-go="chantiers"><div class="l">Chantiers actifs</div><div class="v">${act.length}</div><div class="h">${S.chantiers.filter(c=>c.statut==="bloque").length} bloqué(s)</div></div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Signalements à traiter <a data-go="signalements">Tout voir</a></h3>${openSorted.length?`<div class="list">${openSorted.map(t=>`<div class="li" data-a="ticket" data-id="${t.id}"><div class="grow"><div class="t clip">${esc(t.salle)}${t.poste?` · <span class="mono">${esc(t.poste)}</span>`:""} — ${esc(t.categorie)}</div><div class="tiny clip">${esc(t.description)}</div><div class="tiny">${esc(t.nom||"Anonyme")} · ${fmtDT(t.createdAt)}</div></div>${pill(URG,t.urgence)} ${pill(TSTAT,t.statut)}</div>`).join("")}</div>`:`<div class="muted">Rien en attente.</div>`}</div>
    <div class="card"><h3>Chantiers en cours <a data-go="chantiers">Tout voir</a></h3>${act.length?`<div class="list">${act.slice(0,6).map(c=>{const p=prog(c);return `<div class="li" data-a="chantier" data-id="${c.id}"><div class="grow"><div class="row" style="justify-content:space-between"><span class="t clip">${esc(c.titre)}</span>${pill(CSTAT,c.statut)}</div>${p.n?`<div class="bar" style="margin-top:6px"><i style="width:${p.pct}%"></i></div><div class="tiny" style="margin-top:3px">${p.d}/${p.n} étapes${c.echeance?` · échéance ${fmtD(c.echeance)}`:""}</div>`:`<div class="tiny">${c.echeance?`échéance ${fmtD(c.echeance)}`:"pas d'étapes"}</div>`}</div></div>`}).join("")}</div>`:`<div class="muted">Aucun chantier actif.</div>`}</div>
    <div class="card"><h3>Dernières interventions <a data-go="journal">Journal</a></h3>${S.journal.length?`<div class="list">${S.journal.slice(0,6).map(j=>`<div class="li" data-a="journal" data-id="${j.id}"><div class="tiny mono" style="width:78px;flex:none;padding-top:2px">${fmtD(j.date)}</div><div class="grow"><div class="t clip">${esc(j.description)}</div><div class="tiny">${esc(j.categorie)}${j.salle?` · ${esc(j.salle)}`:""}${j.poste?` · ${esc(j.poste)}`:""}</div></div></div>`).join("")}</div>`:`<div class="muted">Le journal est vide.</div>`}</div>
    <div class="card"><h3>Réserve & prêts <a data-go="prets">Prêts</a></h3>${dashStock()}</div>
    <div class="card"><h3>Parc par salle <a data-go="parc">Inventaire</a></h3>${sk.length?`<div class="salle-grid">${sk.map(s=>{const b=bySalle[s];return `<div class="sg" data-salle="${esc(s)}"><b>${esc(s)}</b><div class="tiny">${b.n} poste${b.n>1?"s":""} · W11 ${b.w}/${b.n}</div>${b.k?`<div class="tiny" style="color:var(--red)">${b.k} en panne</div>`:""}<div class="bar" style="margin-top:6px"><i style="width:${Math.round(b.w/b.n*100)}%"></i></div></div>`}).join("")}</div>`:`<div class="muted">Aucun poste. Importe ton inventaire depuis l'onglet Parc.</div>`}</div>
  </div>`;
}

/* ----- Parc ----- */
const FLAGS=[["veyon","Veyon clé"],["fond","Fond"],["win","Version"]];
const isPC=p=>p.type==="PC"||p.type==="Portable";
const aFaire=p=>isPC(p)&&p.etat!=="hs"&&FLAGS.some(([k])=>!p[k]);
const flagBtn=(p,k,l)=>isPC(p)&&p.etat!=="hs"?`<button type="button" class="flag${p[k]?" on":""}" data-a="flag" data-id="${p.id}" data-k="${k}" title="${l}">${p[k]?"✓":"·"}</button>`:"";
function parcRows(){const f=S.f.parc,q=f.q.toLowerCase();return S.parc.filter(p=>(!f.salle||p.salle===f.salle)&&(!f.type||p.type===f.type)&&(!f.os||p.os===f.os)&&(!f.etat||p.etat===f.etat)&&(f.suivi!=="afaire"||aFaire(p))&&(f.suivi!=="fait"||(isPC(p)&&!aFaire(p)))&&(!q||[p.nom,p.salle,p.modele,p.notes,p.serie,p.ip].join(" ").toLowerCase().includes(q))).sort((a,b)=>String(a.salle).localeCompare(String(b.salle),"fr",{numeric:true})||String(a.nom).localeCompare(String(b.nom),"fr",{numeric:true}))}
function parcList(){const r=parcRows();if(!S.parc.length)return`<div class="empty">Aucun équipement pour l'instant.<br><br><button class="btn primary" data-a="import">Importer un inventaire</button> <button class="btn" data-a="newParc">Ajouter à la main</button></div>`;
  const pcs=r.filter(p=>isPC(p)&&p.etat!=="hs"),cnt=k=>pcs.filter(p=>p[k]).length;
  const resume=pcs.length?`<div class="suivi">${FLAGS.map(([k,l])=>{const n=cnt(k),pc=Math.round(n/pcs.length*100);return `<div><span class="tiny">${l}</span> <b>${n}/${pcs.length}</b><div class="bar"><i style="width:${pc}%"></i></div></div>`}).join("")}<div><span class="tiny">Reste à faire</span> <b style="color:${pcs.filter(aFaire).length?"var(--red)":"var(--green)"}">${pcs.filter(aFaire).length} poste(s)</b></div></div>`:"";
  return `${resume}<div class="tiny" style="margin-bottom:6px">${r.length} équipement${r.length>1?"s":""} · clique sur ✓ / · pour cocher sans ouvrir la fiche</div><div class="tblwrap"><table class="tbl"><thead><tr><th>Nom</th><th>Salle</th><th>Type</th><th>Modèle</th><th>OS</th><th>État</th><th title="Veyon passé en clé « Ecoles »">Veyon</th><th title="Fond + écran de verrouillage bloqués">Fond</th><th title="Version Windows verrouillée">Version</th><th>Notes</th></tr></thead><tbody>${r.map(p=>`<tr class="click${p.etat==="hs"?" hs":""}" data-a="parc" data-id="${p.id}"><td class="mono">${esc(p.nom)}</td><td>${esc(p.salle)}</td><td>${esc(p.type)}</td><td class="muted">${esc(p.modele)}</td><td>${p.os==="Windows 11"?'<span class="pill p-teal">W11</span>':p.os==="Windows 10"?'<span class="pill p-amber">W10</span>':esc(p.os)}</td><td>${pill(ETATS,p.etat)}</td>${FLAGS.map(([k,l])=>`<td class="fc">${flagBtn(p,k,l)}</td>`).join("")}<td class="tiny" style="max-width:260px">${esc(p.notes)}</td></tr>`).join("")}</tbody></table></div>`}
function parcView(){const f=S.f.parc;return head("Parc informatique",`${S.parc.length} équipements recensés`,`<button class="btn" data-a="csvParc">Exporter CSV</button><button class="btn" data-a="import">Importer</button><button class="btn primary" data-a="newParc">+ Équipement</button>`)+
 `<div class="filters" data-fl="parc"><input type="search" name="q" placeholder="Rechercher un poste, modèle, n° de série…" value="${esc(f.q)}"><select name="salle">${opts(salles(),f.salle,"Toutes les salles")}</select><select name="type">${opts(TYPES,f.type,"Tous types")}</select><select name="os">${opts(OS,f.os,"Tous OS")}</select><select name="etat">${opts(Object.entries(ETATS).map(([k,v])=>[k,v[0]]),f.etat,"Tous états")}</select><select name="suivi">${opts([["afaire","Reste à faire (Veyon / fond / version)"],["fait","Postes terminés"]],f.suivi,"Suivi : tous")}</select></div><div id="list">${parcList()}</div>`}

/* ----- Journal ----- */
function journalRows(){const f=S.f.journal,q=f.q.toLowerCase();return S.journal.filter(j=>(!f.cat||j.categorie===f.cat)&&(!f.salle||j.salle===f.salle)&&(!q||[j.description,j.poste,j.salle].join(" ").toLowerCase().includes(q)))}
function journalList(){const r=journalRows();if(!S.journal.length)return`<div class="empty">Ton journal de bord numérique est vide.<br><br><button class="btn primary" data-a="newJournal">+ Première entrée</button></div>`;
 let last="",out="";for(const j of r){const m=(j.date||"").slice(0,7);if(m!==last){last=m;const x=new Date((m||"2000-01")+"-15");out+=`<tr><td colspan="5" style="background:var(--bg);font-weight:600;font-size:12.5px;color:var(--ink2)">${isNaN(x)?"Sans date":x.toLocaleDateString("fr-FR",{month:"long",year:"numeric"})}</td></tr>`}
 out+=`<tr class="click" data-a="journal" data-id="${j.id}"><td class="mono tiny" style="white-space:nowrap">${fmtD(j.date)}</td><td><span class="pill">${esc(j.categorie)}</span></td><td>${esc(j.salle)}${j.poste?`<div class="mono tiny">${esc(j.poste)}</div>`:""}</td><td style="white-space:pre-wrap">${esc(j.description)}</td><td class="tiny">${j.duree?esc(j.duree)+" min":""}</td></tr>`}
 return `<div class="tiny" style="margin-bottom:6px">${r.length} entrée${r.length>1?"s":""}</div><div class="tblwrap"><table class="tbl"><thead><tr><th>Date</th><th>Catégorie</th><th>Lieu</th><th>Description</th><th>Durée</th></tr></thead><tbody>${out}</tbody></table></div>`}
function journalView(){const f=S.f.journal;return head("Journal de bord","Tout ce qui a été fait sur le parc, daté",`<button class="btn" data-a="csvJournal">Exporter CSV</button><button class="btn" data-a="importJournal">Importer</button><button class="btn primary" data-a="newJournal">+ Entrée</button>`)+
 `<div class="filters" data-fl="journal"><input type="search" name="q" placeholder="Rechercher…" value="${esc(f.q)}"><select name="cat">${opts(JCAT,f.cat,"Toutes catégories")}</select><select name="salle">${opts([...new Set(S.journal.map(j=>j.salle).filter(Boolean))].sort(),f.salle,"Tous lieux")}</select></div><div id="list">${journalList()}</div>`}

/* ----- Signalements ----- */
function ticketRows(){const f=S.f.tickets,q=f.q.toLowerCase();return S.tickets.filter(t=>(f.statut==="actifs"?t.statut!=="resolu":!f.statut||t.statut===f.statut)&&(!q||[t.salle,t.poste,t.description,t.categorie,t.nom].join(" ").toLowerCase().includes(q)))}
function ticketList(){const r=ticketRows();if(!r.length)return`<div class="empty">${S.tickets.length?"Aucun signalement avec ces filtres.":`Aucun signalement reçu. Donne aux profs le lien de la <a href="/" target="_blank">page de signalement</a>.`}</div>`;
 return `<div class="tblwrap"><table class="tbl"><thead><tr><th>Reçu</th><th>Lieu</th><th>Problème</th><th>Par</th><th>Urgence</th><th>Statut</th></tr></thead><tbody>${r.map(t=>`<tr class="click" data-a="ticket" data-id="${t.id}"><td class="tiny" style="white-space:nowrap">${fmtDT(t.createdAt)}</td><td>${esc(t.salle)}${t.poste?`<div class="mono tiny">${esc(t.poste)}</div>`:""}</td><td><b style="font-weight:500">${esc(t.categorie)}</b><div class="tiny" style="max-width:380px">${esc(t.description)}</div></td><td class="tiny">${esc(t.nom||"Anonyme")}</td><td>${pill(URG,t.urgence)}</td><td>${pill(TSTAT,t.statut)}</td></tr>`).join("")}</tbody></table></div>`}
function ticketsView(){const f=S.f.tickets;return head("Signalements","Pannes remontées par les enseignants",`<button class="btn" data-a="csvTickets">Exporter CSV</button><button class="btn primary" data-a="newTicket">+ Signalement</button>`)+
 `<div class="filters" data-fl="tickets"><input type="search" name="q" placeholder="Rechercher…" value="${esc(f.q)}"><select name="statut">${opts([["actifs","Ouverts + en cours"],["ouvert","Ouverts"],["en_cours","En cours"],["resolu","Résolus"]],f.statut,"Tous")}</select></div><div id="list">${ticketList()}</div>`}

/* ----- Chantiers ----- */
function chantiersView(){
  const po={haute:0,normale:1,basse:2};
  const cols=Object.entries(CSTAT).map(([k,v])=>{const items=S.chantiers.filter(c=>(c.statut||"a_faire")===k).sort((a,b)=>(po[a.priorite]??1)-(po[b.priorite]??1));
   return `<div class="col" data-col="${k}"><h4>${v[0]}<span>${items.length}</span></h4>${items.map(c=>{const p=prog(c);return `<div class="ch" draggable="true" data-a="chantier" data-id="${c.id}"><div class="t">${esc(c.titre)}</div>${c.description?`<div class="tiny" style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden">${esc(c.description)}</div>`:""}<div class="meta">${pill(PRIO,c.priorite)}${c.echeance?`<span class="pill">${fmtD(c.echeance)}</span>`:""}${c.interlocuteur?`<span class="pill">${esc(c.interlocuteur)}</span>`:""}</div>${p.n?`<div class="bar"><i style="width:${p.pct}%"></i></div><div class="tiny" style="margin-top:3px">${p.d}/${p.n} étapes</div>`:""}</div>`}).join("")}</div>`}).join("");
  return head("Chantiers & tâches","Glisse une carte dans une autre colonne pour changer son statut",`<button class="btn primary" data-a="newChantier">+ Chantier</button>`)+(S.chantiers.length?`<div class="kanban">${cols}</div>`:`<div class="empty">Aucun chantier.<br><br><button class="btn primary" data-a="newChantier">+ Créer un chantier</button></div>`);
}


/* ----- Réserve (stock) ----- */
const norm=s=>String(s??"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]/g,"");
const stockFind=nom=>S.stock.find(x=>norm(x.nom)===norm(nom));
const stockBas=x=>Number(x.seuil)>0&&Number(x.quantite||0)<=Number(x.seuil);
function stockView(){const f=S.f.stock;
  const head_=head("Réserve","Matériel rangé dans les boîtes · + / − pour mettre à jour",`<button class="btn" data-a="importAll">Importer</button><button class="btn" data-a="csvStock">Exporter CSV</button><button class="btn primary" data-a="newStock">+ Article</button>`);
  if(!S.stock.length)return head_+`<div class="empty">La réserve est vide.<br><br><button class="btn primary" data-a="seedStock">Créer les ${STOCK_DEFAUT.length} catégories des étiquettes</button> <button class="btn" data-a="newStock">Ajouter à la main</button></div>`;
  return head_+`<div class="filters" data-fl="stock"><input type="search" name="q" placeholder="Rechercher un article…" value="${esc(f.q)}"></div><div id="list">${stockList()}</div>`}
function stockList(){const q=norm(S.f.stock.q);const r=S.stock.filter(x=>!q||norm(x.nom+" "+(x.notes||"")+" "+x.famille).includes(q));
  const fams=[...SFAM,...new Set(r.map(x=>x.famille).filter(f=>!SFAM.includes(f)))];
  const bas=S.stock.filter(stockBas).length;
  return (bas?`<div class="banner">${bas} article(s) en stock bas (sous le seuil).</div>`:"")+fams.map(fa=>{const it=r.filter(x=>(x.famille||"Autre")===fa).sort((a,b)=>String(a.nom).localeCompare(String(b.nom),"fr"));if(!it.length)return"";
   return `<h3 class="famh">${esc(fa)}</h3><div class="tblwrap" style="margin-bottom:16px"><table class="tbl"><tbody>${it.map(x=>`<tr class="click${stockBas(x)?" low":""}" data-a="stock" data-id="${x.id}"><td><b style="font-weight:500">${esc(x.nom)}</b>${x.notes?`<div class="tiny">${esc(x.notes)}</div>`:""}</td><td style="width:190px;white-space:nowrap"><div class="qty"><button type="button" class="btn sm" data-a="qty" data-id="${x.id}" data-d="-1">−</button><b>${Number(x.quantite||0)}</b><button type="button" class="btn sm" data-a="qty" data-id="${x.id}" data-d="1">+</button></div></td><td class="tiny" style="width:120px">${Number(x.seuil)>0?`seuil ${x.seuil}`:""}${stockBas(x)?' <span class="pill p-red">bas</span>':""}</td></tr>`).join("")}</tbody></table></div>`}).join("")||`<div class="empty">Aucun article avec ce filtre.</div>`}
function editStock(x={}){
  openModal(x.id?"Article de la réserve":"Nouvel article",`<div class="fg">
   <div class="f full"><label>Nom *</label><input name="nom" required value="${esc(x.nom)}" placeholder="ex. Câbles HDMI"></div>
   <div class="f"><label>Famille</label><input name="famille" list="dl-fam" value="${esc(x.famille||"")}"><datalist id="dl-fam">${SFAM.map(f=>`<option value="${esc(f)}">`).join("")}</datalist></div>
   <div class="f"><label>Quantité</label><input type="number" name="quantite" value="${esc(x.quantite??0)}"></div>
   <div class="f"><label>Seuil d'alerte</label><input type="number" min="0" name="seuil" value="${esc(x.seuil??0)}" placeholder="0 = pas d'alerte"></div>
   <div class="f full"><label>Précisions</label><input name="notes" value="${esc(x.notes)}" placeholder="ex. IEC C13, 1,8 m"></div></div>`,
  async d=>{const nom=d.nom.trim();if(!nom)return false;const ex=stockFind(nom);if(ex&&ex.id!==x.id){toast("Cet article existe déjà");return false}
    const data={nom,famille:d.famille.trim()||"Autre",quantite:Number(d.quantite)||0,seuil:Math.max(0,Number(d.seuil)||0),notes:d.notes.trim(),updatedAt:serverTimestamp()};
    if(x.id)return write(()=>updateDoc(ref("stock",x.id),data),"Article enregistré");
    return write(()=>setDoc(ref("stock",slug(nom)),data),"Article ajouté")},
  {onDelete:x.id?()=>write(()=>deleteDoc(ref("stock",x.id)),"Article supprimé"):null});
}
async function seedStock(){const b=writeBatch(db);for(const [nom,famille,notes] of STOCK_DEFAUT)if(!stockFind(nom))b.set(ref("stock",slug(nom)),{nom,famille,notes:notes||"",quantite:0,seuil:0,updatedAt:serverTimestamp()});await write(()=>b.commit(),"Catégories créées : il reste à saisir les quantités")}

/* ----- Prêts ----- */
const pretsRetard=()=>S.prets.filter(x=>!x.rendu&&x.retourPrevu&&x.retourPrevu<today());
function pretsView(){const f=S.f.prets;
  return head("Prêts de matériel","Qui a emprunté quoi, et quand il doit le rendre",`<button class="btn" data-a="csvPrets">Exporter CSV</button><button class="btn primary" data-a="newPret">+ Prêt</button>`)+
  `<div class="filters" data-fl="prets"><select name="statut">${opts([["cours","En cours"],["retard","En retard"],["rendus","Rendus"]],f.statut,"Tous")}</select></div><div id="list">${pretsList()}</div>`}
function pretsRows(){const f=S.f.prets.statut,t=today();return S.prets.filter(x=>f==="cours"?!x.rendu:f==="retard"?(!x.rendu&&x.retourPrevu&&x.retourPrevu<t):f==="rendus"?x.rendu:true).sort((a,b)=>String(b.dateSortie).localeCompare(String(a.dateSortie)))}
function pretsList(){const r=pretsRows(),t=today();if(!r.length)return`<div class="empty">${S.prets.length?"Aucun prêt avec ce filtre.":`Aucun prêt enregistré.<br><br><button class="btn primary" data-a="newPret">+ Premier prêt</button>`}</div>`;
  return `<div class="tblwrap"><table class="tbl"><thead><tr><th>Matériel</th><th>Emprunteur</th><th>Sorti le</th><th>Retour prévu</th><th>Statut</th><th></th></tr></thead><tbody>${r.map(x=>{const late=!x.rendu&&x.retourPrevu&&x.retourPrevu<t;
   return `<tr class="click" data-a="pret" data-id="${x.id}"><td><b style="font-weight:500">${esc(x.materiel)}</b>${Number(x.quantite)>1?` ×${x.quantite}`:""}${x.notes?`<div class="tiny">${esc(x.notes)}</div>`:""}</td><td>${esc(x.emprunteur)}</td><td class="tiny">${fmtD(x.dateSortie)}</td><td class="tiny">${fmtD(x.retourPrevu)}</td><td>${x.rendu?`<span class="pill p-green">Rendu ${fmtD(x.dateRetour)}</span>`:late?'<span class="pill p-red">En retard</span>':'<span class="pill p-blue">En cours</span>'}</td><td>${x.rendu?"":`<button type="button" class="btn sm" data-a="rendre" data-id="${x.id}">Rendu</button>`}</td></tr>`}).join("")}</tbody></table></div>`}
function editPret(x={}){
  const sopts=`<option value="">— pas pris dans la réserve —</option>`+[...S.stock].sort((a,b)=>String(a.nom).localeCompare(String(b.nom),"fr")).map(s=>`<option value="${s.id}"${s.id===x.stockId?" selected":""}>${esc(s.nom)} (${Number(s.quantite||0)})</option>`).join("");
  openModal(x.id?"Prêt":"Nouveau prêt",`<div class="fg">
   <div class="f full"><label>Matériel *</label><input name="materiel" required value="${esc(x.materiel)}" placeholder="ex. Portable HP n°3, câble HDMI…"></div>
   <div class="f"><label>Pris dans la réserve</label><select name="stockId" ${x.id?"disabled":""}>${sopts}</select></div>
   <div class="f"><label>Quantité</label><input type="number" min="1" name="quantite" value="${esc(x.quantite||1)}" ${x.id?"readonly":""}></div>
   <div class="f"><label>Emprunteur *</label><input name="emprunteur" required value="${esc(x.emprunteur)}" placeholder="ex. M. Brechet (anglais)"></div>
   <div class="f"><label>Sorti le</label><input type="date" name="dateSortie" value="${esc(x.dateSortie||today())}"></div>
   <div class="f"><label>Retour prévu</label><input type="date" name="retourPrevu" value="${esc(x.retourPrevu)}"></div>
   <div class="f full"><label>Notes</label><input name="notes" value="${esc(x.notes)}"></div></div>
   ${x.stockId&&!x.rendu?`<div class="tiny" style="margin-top:8px">Pris dans la réserve : il y sera remis automatiquement quand tu cliques sur « Rendu ».</div>`:""}`,
  async d=>{const data={materiel:d.materiel.trim(),emprunteur:d.emprunteur.trim(),dateSortie:d.dateSortie||today(),retourPrevu:d.retourPrevu||"",notes:d.notes.trim(),updatedAt:serverTimestamp()};
    if(x.id)return write(()=>updateDoc(ref("prets",x.id),data),"Prêt enregistré");
    const q=Math.max(1,Number(d.quantite)||1),sid=d.stockId||"";
    const b=writeBatch(db);b.set(doc(collection(db,"prets")),{...data,stockId:sid,quantite:q,rendu:false,dateRetour:"",createdAt:serverTimestamp()});
    if(sid)b.update(ref("stock",sid),{quantite:increment(-q),updatedAt:serverTimestamp()});
    return write(()=>b.commit(),sid?"Prêt enregistré · réserve mise à jour":"Prêt enregistré")},
  {onDelete:x.id?()=>write(()=>deleteDoc(ref("prets",x.id)),"Prêt supprimé"):null,
   extra:x.id&&!x.rendu?` <button type="button" class="btn" data-a="rendre" data-id="${x.id}">Marquer rendu</button>`:""});
}
async function rendre(id){const x=S.prets.find(p=>p.id===id);if(!x||x.rendu)return;$("#modal").innerHTML="";
  const b=writeBatch(db);b.update(ref("prets",id),{rendu:true,dateRetour:today(),updatedAt:serverTimestamp()});
  if(x.stockId&&S.stock.some(s=>s.id===x.stockId))b.update(ref("stock",x.stockId),{quantite:increment(Number(x.quantite)||1),updatedAt:serverTimestamp()});
  await write(()=>b.commit(),`« ${x.materiel} » rendu`);render()}
function dashStock(){const enc=S.prets.filter(x=>!x.rendu),late=pretsRetard(),bas=S.stock.filter(stockBas);
  return `<div class="list">${late.map(x=>`<div class="li" data-a="pret" data-id="${x.id}"><div class="grow"><div class="t clip">${esc(x.materiel)} — ${esc(x.emprunteur)}</div><div class="tiny">retour prévu ${fmtD(x.retourPrevu)}</div></div><span class="pill p-red">En retard</span></div>`).join("")}
   ${bas.slice(0,5).map(x=>`<div class="li" data-go="reserve"><div class="grow"><div class="t clip">${esc(x.nom)}</div><div class="tiny">${Number(x.quantite||0)} en réserve · seuil ${x.seuil}</div></div><span class="pill p-amber">Stock bas</span></div>`).join("")}</div>
   <div class="tiny" style="margin-top:6px">${enc.length} prêt(s) en cours · ${S.stock.length} article(s) en réserve${!late.length&&!bas.length?" · rien à signaler":""}</div>`}

/* ---------- Import universel (fichier JSON préparé par Claude) ----------
   Tableau  → entrées de journal (ancien format)
   Objet    → { id?, journal:[…], stock:[{nom,delta|quantite,famille?,seuil?}], parc:[{nom|noms|salle, veyon?,fond?,win?,etat?,notes?}], prets:[{materiel,emprunteur,retourPrevu?,stock?,quantite?}] }
   "id" empêche d'appliquer deux fois le même fichier. */
function parseImport(txt){
  let o;try{o=JSON.parse(String(txt).replace(/^﻿/,"").trim())}catch(e){return{err:"Texte illisible : ce n'est pas du JSON valide."}}
  if(Array.isArray(o))o={journal:o};if(!o||typeof o!=="object")return{err:"Format inconnu."};
  const str=(v,m)=>String(v??"").trim().slice(0,m),dt=v=>{v=str(v,20);let m=v.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(m)return v;m=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);return m?`${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`:today()};
  const R={id:o.id?slug(o.id):"",journal:[],stock:[],parc:[],prets:[],warn:[],lines:[]};
  const deja=new Set(S.journal.map(j=>j.date+"|"+(j.description||"").trim()));
  for(const e of o.journal||[]){if(!e||!str(e.description,5000))continue;const x={date:dt(e.date),categorie:JCAT.includes(e.categorie)?e.categorie:"Autre",salle:str(e.salle,80),poste:str(e.poste,200),description:str(e.description,5000),duree:Number(e.duree)>0?Math.round(Number(e.duree)):null,ticketId:null};
    const k=x.date+"|"+x.description;if(deja.has(k)){R.warn.push(`Journal : « ${x.description.slice(0,50)}… » déjà présent, ignoré`);continue}deja.add(k);R.journal.push(x)}
  for(const e of o.stock||[]){const nom=str(e?.nom,120);if(!nom)continue;const ex=stockFind(nom);
    if(e.quantite!=null&&e.delta==null){R.stock.push({ex,nom,set:Number(e.quantite)||0,famille:str(e.famille,60),seuil:e.seuil});R.lines.push(`Réserve : ${nom} → ${Number(e.quantite)||0}${ex?"":" (nouvel article)"}`)}
    else{const d=Number(e.delta)||0;if(!d)continue;R.stock.push({ex,nom,delta:d,famille:str(e.famille,60),seuil:e.seuil});R.lines.push(`Réserve : ${nom} ${d>0?"+":""}${d}${ex?` (${Number(ex.quantite||0)} → ${Number(ex.quantite||0)+d})`:" (nouvel article)"}`);if(ex&&Number(ex.quantite||0)+d<0)R.warn.push(`Réserve : ${nom} passerait sous 0`)}}
  for(const e of o.parc||[]){if(!e)continue;let cibles=[];
    if(e.salle&&!e.nom&&!e.noms)cibles=S.parc.filter(p=>norm(p.salle)===norm(e.salle)&&isPC(p)&&p.etat!=="hs");
    else for(const n of (e.noms||[e.nom])){const p=S.parc.find(x=>norm(x.nom)===norm(n));if(p)cibles.push(p);else R.warn.push(`Parc : poste « ${n} » introuvable, ignoré`)}
    const maj={};for(const [k] of FLAGS)if(typeof e[k]==="boolean")maj[k]=e[k];if(e.etat&&ETATS[e.etat])maj.etat=e.etat;if(e.os&&OS.includes(e.os))maj.os=e.os;if(e.notes!=null)maj.notes=str(e.notes,2000);
    if(!cibles.length||!Object.keys(maj).length)continue;for(const p of cibles)R.parc.push({id:p.id,maj});
    R.lines.push(`Parc : ${cibles.length} poste(s)${e.salle&&!e.nom&&!e.noms?` de la salle ${e.salle}`:""} → ${Object.entries(maj).map(([k,v])=>`${(FLAGS.find(f=>f[0]===k)||[k,k])[1]} ${v===true?"✓":v===false?"✗":v}`).join(", ")}`)}
  for(const e of o.prets||[]){const m=str(e?.materiel,160),em=str(e?.emprunteur,120);if(!m||!em)continue;const st=e.stock?stockFind(e.stock):null;if(e.stock&&!st)R.warn.push(`Prêt : article « ${e.stock} » absent de la réserve`);
    R.prets.push({materiel:m,emprunteur:em,dateSortie:dt(e.dateSortie),retourPrevu:e.retourPrevu?dt(e.retourPrevu):"",notes:str(e.notes,300),stockId:st?st.id:"",quantite:Math.max(1,Number(e.quantite)||1)});R.lines.push(`Prêt : ${m} → ${em}`)}
  if(R.journal.length)R.lines.unshift(`Journal : ${R.journal.length} entrée(s)`);
  return R}
function importAll(preload){
  let R=null;
  const show=f=>{const b=f.querySelector("#impall");if(!R){b.innerHTML="";return}if(R.err){b.innerHTML=`<div class="err">${esc(R.err)}</div>`;return}
    b.innerHTML=`${R.lines.length?`<b>Ce qui va être fait :</b><ul>${R.lines.map(l=>`<li>${esc(l)}</li>`).join("")}</ul>`:'<div class="muted">Rien à appliquer.</div>'}${R.warn.length?`<div style="color:var(--amber)"><b>Attention :</b><ul>${R.warn.map(l=>`<li>${esc(l)}</li>`).join("")}</ul></div>`:""}${R.lines.length?'<div class="tiny">Vérifie puis clique sur <b>Appliquer</b>.</div>':""}`};
  const form=openModal("Importer une mise à jour",`<label class="btn primary" style="display:inline-flex;margin-bottom:10px;cursor:pointer">Choisir le fichier .json<input type="file" accept=".json,application/json,.txt" id="impallfile" style="display:none"></label> <span class="tiny">ou glisse le fichier n'importe où dans le panel</span>
   <div class="f full"><textarea name="json" style="min-height:120px" class="mono" placeholder="…ou colle ici le JSON (journal, réserve, parc, prêts)"></textarea></div>
   <div id="impall" style="margin-top:10px;font-size:13px"></div>`,
  async (d,f)=>{R=parseImport(d.json);show(f);if(R.err||!R.lines.length)return false;
    if(!f.dataset.ok){f.dataset.ok=1;f.querySelector("[type=submit]").textContent="Appliquer";return false}
    try{
      if(R.id){const s=await getDoc(ref("imports",R.id));if(s.exists()){f.querySelector("#impall").innerHTML=`<div class="err">Ce fichier (${esc(R.id)}) a déjà été importé le ${fmtDT(s.data().at?.toDate?.().toISOString())} : rien n'a été refait.</div>`;return false}}
      const ops=[];
      for(const e of R.journal)ops.push(b=>b.set(doc(collection(db,"journal")),{...e,createdAt:serverTimestamp()}));
      for(const s of R.stock){if(s.ex){const u={updatedAt:serverTimestamp()};if(s.set!=null)u.quantite=s.set;else u.quantite=increment(s.delta);if(s.seuil!=null)u.seuil=Math.max(0,Number(s.seuil)||0);ops.push(b=>b.update(ref("stock",s.ex.id),u))}
        else ops.push(b=>b.set(ref("stock",slug(s.nom)),{nom:s.nom,famille:s.famille||"Autre",quantite:s.set!=null?s.set:Math.max(0,s.delta),seuil:Math.max(0,Number(s.seuil)||0),notes:"",updatedAt:serverTimestamp()}))}
      for(const p of R.parc)ops.push(b=>b.update(ref("parc",p.id),{...p.maj,updatedAt:serverTimestamp()}));
      for(const x of R.prets){ops.push(b=>b.set(doc(collection(db,"prets")),{...x,rendu:false,dateRetour:"",createdAt:serverTimestamp(),updatedAt:serverTimestamp()}));if(x.stockId)ops.push(b=>b.update(ref("stock",x.stockId),{quantite:increment(-x.quantite),updatedAt:serverTimestamp()}))}
      if(R.id)ops.push(b=>b.set(ref("imports",R.id),{at:serverTimestamp(),lignes:R.lines.slice(0,50)}));
      for(let i=0;i<ops.length;i+=400){const b=writeBatch(db);ops.slice(i,i+400).forEach(fn=>fn(b));await b.commit()}
    }catch(e){console.error(e);f.querySelector("#impall").innerHTML=`<div class="err">${esc(errMsg(e))}</div>`;return false}
    toast("Mise à jour importée");return true},{wide:true});
  const go_=txt=>{const ta=form.querySelector('[name=json]');ta.value=String(txt).replace(/^﻿/,"");R=parseImport(ta.value);show(form);ready()};
  const ready=()=>{const ok=R&&!R.err&&R.lines.length;if(ok)form.dataset.ok=1;else delete form.dataset.ok;form.querySelector("[type=submit]").textContent=ok?"Appliquer":"Enregistrer"};
  form.querySelector("#impallfile").addEventListener("change",async e=>{const f=e.target.files[0];if(f)go_(await f.text())});
  form.querySelector('[name=json]').addEventListener("input",e=>{R=parseImport(e.target.value);show(form);ready()});
  form.addEventListener("dragover",e=>e.preventDefault());
  form.addEventListener("drop",async e=>{const f=e.dataTransfer?.files?.[0];if(!f)return;e.preventDefault();go_(await f.text())});
  if(preload!=null)go_(preload);
}

/* ---------- Fenêtres d'édition ---------- */
function openModal(title,html,onSubmit,{onDelete,wide,extra}={}){
  const m=$("#modal");
  m.innerHTML=`<div class="ov"><form class="modal" style="${wide?"max-width:720px":""}"><h2>${title}</h2>${html}<div class="mfoot"><div>${onDelete?'<button type="button" class="btn danger" data-m="del">Supprimer</button>':""}${extra||""}</div><div class="row"><button type="button" class="btn" data-m="close">Annuler</button><button class="btn primary" type="submit">Enregistrer</button></div></div></form></div>`;
  const form=m.querySelector("form");
  const close=()=>{m.innerHTML="";document.removeEventListener("keydown",esck);render()};
  const esck=e=>{if(e.key==="Escape")close()};document.addEventListener("keydown",esck);
  m.querySelector(".ov").addEventListener("mousedown",e=>{if(e.target.classList.contains("ov"))close()});
  m.querySelector('[data-m="close"]').onclick=close;
  if(onDelete)m.querySelector('[data-m="del"]').onclick=e=>{const b=e.currentTarget;if(b.dataset.c){onDelete().then(ok=>ok!==false&&close())}else{b.dataset.c=1;b.textContent="Confirmer la suppression ?"}};
  form.onsubmit=async e=>{e.preventDefault();const btn=form.querySelector('[type=submit]');btn.disabled=true;const ok=await onSubmit(Object.fromEntries(new FormData(form)),form);btn.disabled=false;if(ok!==false)close()};
  const first=form.querySelector("input:not([disabled]):not([readonly]),select,textarea");if(first)setTimeout(()=>first.focus(),30);
  return form;
}
const dl=id=>`<datalist id="${id}">${salles().map(s=>`<option value="${esc(s)}">`).join("")}</datalist>`;

function editParc(p={}){
  openModal(p.id?"Modifier l'équipement":"Nouvel équipement",`<div class="fg">
   <div class="f"><label>Nom réseau *</label><input name="nom" required class="mono" value="${esc(p.nom)}" ${p.id?"readonly":""} placeholder="ex. s101-p03"></div>
   <div class="f"><label>Salle</label><input name="salle" list="dl-s" value="${esc(p.salle)}">${dl("dl-s")}</div>
   <div class="f"><label>Type</label><select name="type">${opts(TYPES,p.type||"PC")}</select></div>
   <div class="f"><label>Modèle</label><input name="modele" value="${esc(p.modele)}" placeholder="ex. Dell OptiPlex 7010"></div>
   <div class="f"><label>Système</label><select name="os">${opts(OS,p.os||"Windows 10")}</select></div>
   <div class="f"><label>État</label><select name="etat">${mopts(ETATS,p.etat||"ok")}</select></div>
   <div class="f"><label>N° de série / inventaire</label><input name="serie" value="${esc(p.serie)}"></div>
   <div class="f"><label>Adresse IP / MAC</label><input name="ip" class="mono" value="${esc(p.ip)}"></div>
   <div class="f full"><label>Suivi</label><div class="row" style="gap:16px">${FLAGS.map(([k,l])=>`<label style="display:flex;gap:6px;align-items:center;font-size:13px"><input type="checkbox" name="${k}" ${p[k]?"checked":""} style="width:auto"> ${l}</label>`).join("")}</div></div>
   <div class="f full"><label>Notes</label><textarea name="notes" style="min-height:60px">${esc(p.notes)}</textarea></div></div>
   ${p.id?`<div class="tiny" style="margin-top:8px">Dernière modif : ${fmtDT(p.updatedAt)}</div>`:""}`,
  async d=>{const nom=d.nom.trim();if(!nom)return false;const id=p.id||slug(nom);if(!p.id&&S.parc.some(x=>x.id===id)){toast("Ce nom existe déjà");return false}
    const data={nom,salle:d.salle.trim(),type:d.type,modele:d.modele.trim(),os:d.os,etat:d.etat,serie:d.serie.trim(),ip:d.ip.trim(),notes:d.notes.trim(),veyon:!!d.veyon,fond:!!d.fond,win:!!d.win,updatedAt:serverTimestamp()};
    return write(()=>setDoc(ref("parc",id),data),p.id?"Équipement mis à jour":"Équipement ajouté")},
  {onDelete:p.id?()=>write(()=>deleteDoc(ref("parc",p.id)),"Supprimé"):null,
   extra:p.id?` <button type="button" class="btn" data-a="logFromParc" data-id="${p.id}">+ Intervention</button>`:""});
}
function editJournal(j={}){
  openModal(j.id?"Modifier l'entrée":"Nouvelle entrée au journal",`<div class="fg">
   <div class="f"><label>Date *</label><input type="date" name="date" required value="${esc(j.date||today())}"></div>
   <div class="f"><label>Catégorie</label><select name="categorie">${opts(JCAT,j.categorie||"Intervention")}</select></div>
   <div class="f"><label>Lieu / salle</label><input name="salle" list="dl-s2" value="${esc(j.salle)}">${dl("dl-s2")}</div>
   <div class="f"><label>Poste(s) concerné(s)</label><input name="poste" class="mono" value="${esc(j.poste)}"></div>
   <div class="f full"><label>Ce qui a été fait *</label><textarea name="description" required>${esc(j.description)}</textarea></div>
   <div class="f"><label>Durée (min)</label><input type="number" min="0" name="duree" value="${esc(j.duree)}"></div></div>`,
  async d=>{const data={date:d.date,categorie:d.categorie,salle:d.salle.trim(),poste:d.poste.trim(),description:d.description.trim(),duree:d.duree?Number(d.duree):null,ticketId:j.ticketId||null};
    if(j.id)return write(()=>updateDoc(ref("journal",j.id),data),"Entrée modifiée");
    return write(()=>addDoc(collection(db,"journal"),{...data,createdAt:serverTimestamp()}),"Ajouté au journal")},
  {onDelete:j.id?()=>write(()=>deleteDoc(ref("journal",j.id)),"Entrée supprimée"):null});
}
function editTicket(t={}){
  openModal(t.id?"Signalement":"Nouveau signalement",`<div class="fg">
   <div class="f"><label>Salle *</label><input name="salle" required list="dl-s3" value="${esc(t.salle)}">${dl("dl-s3")}</div>
   <div class="f"><label>Poste</label><input name="poste" class="mono" value="${esc(t.poste)}"></div>
   <div class="f"><label>Type de problème *</label><select name="categorie" required>${opts(TCAT,t.categorie||TCAT[0])}</select></div>
   <div class="f"><label>Urgence</label><select name="urgence">${mopts(URG,t.urgence||"normale")}</select></div>
   <div class="f full"><label>Description *</label><textarea name="description" required>${esc(t.description)}</textarea></div>
   <div class="f"><label>Statut</label><select name="statut">${mopts(TSTAT,t.statut||"ouvert")}</select></div>
   <div class="f"><label>Signalé par</label><input name="nom" value="${esc(t.nom)}"></div>
   <div class="f full"><label>Réponse visible par l'enseignant (avec son code de suivi)</label><textarea name="reponse" style="min-height:60px" placeholder="ex. Câble réseau remplacé, ça remarche.">${esc(t.reponse)}</textarea></div>
   ${t.id&&t.statut!=="resolu"?`<label class="f full" style="flex-direction:row;gap:8px;align-items:center;font-size:13px"><input type="checkbox" name="log" checked style="width:auto"> Consigner dans le journal de bord si je passe en « Résolu »</label>`:""}
  </div>${t.id?`<div class="tiny" style="margin-top:8px">Reçu le ${fmtDT(t.createdAt)}${t.resolvedAt?` · résolu le ${fmtDT(t.resolvedAt)}`:""} · code de suivi <span class="mono" style="user-select:all">${esc(t.id)}</span></div>`:""}`,
  async d=>{const data={salle:d.salle.trim(),poste:d.poste.trim(),categorie:d.categorie,urgence:d.urgence,description:d.description.trim(),statut:d.statut,reponse:d.reponse.trim(),nom:d.nom.trim(),updatedAt:serverTimestamp()};
    const becameResolved=d.statut==="resolu"&&t.statut!=="resolu";
    if(becameResolved)data.resolvedAt=serverTimestamp();
    let ok;
    if(t.id)ok=await write(()=>updateDoc(ref("tickets",t.id),data),"Signalement mis à jour");
    else ok=await write(()=>addDoc(collection(db,"tickets"),{...data,createdAt:serverTimestamp()}),"Signalement créé");
    if(ok&&t.id&&becameResolved&&d.log)await write(()=>addDoc(collection(db,"journal"),{date:today(),categorie:"Intervention",salle:data.salle,poste:data.poste,description:`[Signalement] ${data.categorie} — ${data.description}${data.reponse?"\n→ "+data.reponse:""}`,duree:null,ticketId:t.id,createdAt:serverTimestamp()}),"Résolu et consigné au journal");
    return ok},
  {onDelete:t.id?()=>write(()=>deleteDoc(ref("tickets",t.id)),"Signalement supprimé"):null});
}
function editChantier(c={}){
  let taches=(c.taches||[]).map(x=>({...x}));
  const tl=()=>taches.map((x,i)=>`<div class="task${x.done?" done":""}"><input type="checkbox" data-ti="${i}" ${x.done?"checked":""}><input type="text" data-tt="${i}" value="${esc(x.t)}"><button type="button" class="btn sm" data-tx="${i}" title="Retirer">✕</button></div>`).join("");
  const form=openModal(c.id?"Chantier":"Nouveau chantier",`<div class="fg">
   <div class="f full"><label>Titre *</label><input name="titre" required value="${esc(c.titre)}"></div>
   <div class="f"><label>Statut</label><select name="statut">${mopts(CSTAT,c.statut||"a_faire")}</select></div>
   <div class="f"><label>Priorité</label><select name="priorite">${mopts(PRIO,c.priorite||"normale")}</select></div>
   <div class="f"><label>Échéance</label><input type="date" name="echeance" value="${esc(c.echeance)}"></div>
   <div class="f"><label>Interlocuteur</label><input name="interlocuteur" value="${esc(c.interlocuteur)}" placeholder="ex. Iris Technology, DSIN"></div>
   <div class="f full"><label>Description / notes</label><textarea name="description">${esc(c.description)}</textarea></div>
   <div class="f full"><label>Étapes</label><div id="tl">${tl()}</div><div class="row" style="margin-top:6px"><input id="newtask" placeholder="Ajouter une étape puis Entrée (ou coller une liste)" style="flex:1;border:1px solid var(--line);background:var(--bg);padding:7px 10px;border-radius:8px"><button type="button" class="btn sm" id="addtask">Ajouter</button></div></div></div>`,
  async d=>{const data={titre:d.titre.trim(),statut:d.statut,priorite:d.priorite,echeance:d.echeance,interlocuteur:d.interlocuteur.trim(),description:d.description.trim(),taches:taches.filter(x=>x.t.trim()),updatedAt:serverTimestamp()};
    if(c.id)return write(()=>updateDoc(ref("chantiers",c.id),data),"Chantier enregistré");
    return write(()=>addDoc(collection(db,"chantiers"),{...data,createdAt:serverTimestamp()}),"Chantier créé")},
  {wide:true,onDelete:c.id?()=>write(()=>deleteDoc(ref("chantiers",c.id)),"Chantier supprimé"):null});
  const box=form.querySelector("#tl"),inp=form.querySelector("#newtask");
  const add=()=>{const v=inp.value.trim();if(!v)return;taches.push({id:Math.random().toString(36).slice(2,9),t:v,done:false});inp.value="";box.innerHTML=tl();inp.focus()};
  form.querySelector("#addtask").onclick=add;
  inp.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();add()}});
  // Coller une liste (une étape par ligne) : puces et numéros retirés automatiquement
  inp.addEventListener("paste",e=>{const txt=(e.clipboardData||window.clipboardData)?.getData("text")||"";const lignes=txt.split(/\r?\n/).map(l=>l.replace(/^\s*(?:[-*•▪◦]|\d+[.)]|\[[ xX]?\])\s*/,"").trim()).filter(Boolean);
    if(lignes.length<2)return;e.preventDefault();for(const t of lignes)taches.push({id:Math.random().toString(36).slice(2,9),t,done:false});inp.value="";box.innerHTML=tl();toast(`${lignes.length} étapes ajoutées`)});
  box.addEventListener("change",e=>{const i=e.target.dataset.ti;if(i!=null){taches[i].done=e.target.checked;box.innerHTML=tl()}});
  box.addEventListener("input",e=>{const i=e.target.dataset.tt;if(i!=null)taches[i].t=e.target.value});
  box.addEventListener("click",e=>{const i=e.target.dataset.tx;if(i!=null){taches.splice(i,1);box.innerHTML=tl()}});
}

/* ---------- Import d'inventaire (CSV / tableur collé ou fichier) ---------- */
function importParc(){
  const form=openModal("Importer un inventaire",`<p class="muted" style="margin-top:-6px">Choisis un fichier <span class="mono">.csv</span> ou colle un tableau (export OCS Inventory, Kwartz, Excel). Séparateur <span class="mono">;</span>, <span class="mono">,</span> ou tabulation. Si la 1<sup>re</sup> ligne contient des en-têtes (nom, salle, type, modele, os, etat, serie, ip, notes), ils sont utilisés ; sinon l'ordre est : <span class="mono">nom;salle;type;modele;os;etat</span>.</p>
   <input type="file" accept=".csv,.txt,text/csv" id="impfile" style="margin-bottom:8px">
   <div class="f full"><textarea name="csv" style="min-height:200px" class="mono" placeholder="nom;salle;type;modele;os&#10;s101-p01;101;PC;Dell OptiPlex 7010;Windows 11"></textarea></div>
   <label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px"><input type="checkbox" name="merge" checked> Mettre à jour les équipements déjà connus (même nom) sans effacer leurs notes</label>
   <label style="display:flex;gap:8px;align-items:center;margin-top:6px;font-size:13px;color:var(--red)"><input type="checkbox" name="replace"> Remplacer tout le parc : supprimer les équipements qui ne sont pas dans ce fichier</label>
   <div id="imp" class="tiny" style="margin-top:8px"></div>`,
  async (d,f)=>{
    const lines=d.csv.split(/\r?\n/).filter(l=>l.trim());if(!lines.length)return false;
    const sep=lines[0].includes("\t")?"\t":lines[0].includes(";")?";":",";
    const split=l=>{const out=[];let cur="",q=false;for(let i=0;i<l.length;i++){const ch=l[i];if(q){if(ch=='"'&&l[i+1]=='"'){cur+='"';i++}else if(ch=='"')q=false;else cur+=ch}else if(ch=='"')q=true;else if(ch===sep){out.push(cur);cur=""}else cur+=ch}out.push(cur);return out.map(s=>s.trim())};
    const norm=s=>s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z]/g,"");
    const alias={nom:"nom",name:"nom",hostname:"nom",machine:"nom",poste:"nom",ordinateur:"nom",salle:"salle",lieu:"salle",localisation:"salle",room:"salle",type:"type",modele:"modele",model:"modele",os:"os",osname:"os",systeme:"os",etat:"etat",serie:"serie",serial:"serie",ssn:"serie",numerodeserie:"serie",ip:"ip",ipaddr:"ip",adresseip:"ip",notes:"notes",commentaire:"notes"};
    let cols=["nom","salle","type","modele","os","etat"],rows=lines.map(split);
    const h=rows[0].map(c=>alias[norm(c)]);if(h.filter(Boolean).length>=2&&h.includes("nom")){cols=h;rows=rows.slice(1)}
    const osN=v=>{v=(v||"").trim().toLowerCase();if(!v||v==="—"||v==="-"||v==="?")return"—";return/11/.test(v)&&/win/.test(v)?"Windows 11":/10/.test(v)&&/win/.test(v)?"Windows 10":/linux|ubuntu|debian/.test(v)?"Linux":v?"Autre":"—"};
    const etN=v=>{v=norm(v||"");return v.startsWith("pan")?"panne":v.startsWith("hs")||v.startsWith("hors")?"hs":v.startsWith("sur")?"surv":"ok"};
    const typN=v=>{if(!v)return"PC";const m=TYPES.find(t=>norm(t).startsWith(norm(v).slice(0,4)));return m||v};
    const items=rows.map(r=>{const o={};cols.forEach((c,i)=>{if(c&&r[i]!=null)o[c]=r[i]});return o}).filter(o=>o.nom);
    const st=f.querySelector("#imp");let n=0;
    try{
      for(let i=0;i<items.length;i+=400){ // lots de 400 (limite Firestore : 500 par lot)
        const batch=writeBatch(db);
        for(const o of items.slice(i,i+400)){const id=slug(o.nom),ex=S.parc.find(p=>p.id===id);if(ex&&!d.merge)continue;
          batch.set(ref("parc",id),{nom:o.nom,salle:o.salle??ex?.salle??"",type:o.type?typN(o.type):ex?.type||"PC",modele:o.modele??ex?.modele??"",os:o.os?osN(o.os):ex?.os||"—",etat:o.etat?etN(o.etat):ex?.etat||"ok",serie:o.serie??ex?.serie??"",ip:o.ip??ex?.ip??"",notes:o.notes??ex?.notes??"",veyon:!!ex?.veyon,fond:!!ex?.fond,win:!!ex?.win,updatedAt:serverTimestamp()});n++}
        await batch.commit();st.textContent=`Import… ${Math.min(i+400,items.length)}/${items.length}`;
      }
      if(d.replace){
        const garder=new Set(items.map(o=>slug(o.nom)));const suppr=S.parc.filter(p=>!garder.has(p.id));
        if(suppr.length&&!f.dataset.ok){f.dataset.ok=1;st.innerHTML=`<b style="color:var(--red)">${n} équipements importés. ${suppr.length} autres vont être SUPPRIMÉS.</b> Clique encore sur Enregistrer pour confirmer.`;return false}
        for(let i=0;i<suppr.length;i+=400){const b=writeBatch(db);for(const p of suppr.slice(i,i+400))b.delete(ref("parc",p.id));await b.commit()}
        if(suppr.length)toast(`${n} importé(s), ${suppr.length} supprimé(s)`);
      }
    }catch(e){console.error(e);st.textContent=errMsg(e);return false}
    if(!d.replace)toast(`${n} équipement(s) importé(s)`);return true},{wide:true});
  form.querySelector("#impfile").addEventListener("change",async e=>{const file=e.target.files[0];if(!file)return;const buf=await file.arrayBuffer();let txt=new TextDecoder("utf-8").decode(buf);if(txt.includes("�"))txt=new TextDecoder("windows-1252").decode(buf);form.querySelector('[name=csv]').value=txt.replace(/^﻿/,"")});
}

/* ---------- Import d'entrées de journal (JSON collé) ---------- */
function importJournal(preload){
  const ex='[\n  {"date":"2026-11-30","categorie":"Installation","salle":"206","poste":"s206-p01 à p10","description":"Veyon passé en clé…","duree":45}\n]';
  const form=openModal("Importer dans le journal",`<label class="btn primary" style="display:inline-flex;margin-bottom:10px;cursor:pointer">Choisir le fichier .json<input type="file" accept=".json,application/json,.txt" id="impjfile" style="display:none"></label> <span class="tiny">ou glisse le fichier ici / sur la page Journal — l'import démarre tout seul</span>
   <p class="muted">Tu peux aussi coller une liste d'entrées au format JSON. Champs : <span class="mono">date</span> (AAAA-MM-JJ ou JJ/MM/AAAA), <span class="mono">categorie</span>, <span class="mono">salle</span>, <span class="mono">poste</span>, <span class="mono">description</span> (obligatoire), <span class="mono">duree</span> (minutes). Les entrées déjà présentes (même date et même texte) sont ignorées.</p>
   <div class="f full"><textarea name="json" style="min-height:240px" class="mono" placeholder='${esc(ex)}'></textarea></div>
   <div id="impj" class="tiny" style="margin-top:8px"></div>`,
  async (d,f)=>{
    const st=f.querySelector("#impj");let list;
    try{list=JSON.parse(d.json.trim());if(!Array.isArray(list))list=[list]}catch(e){st.textContent="Texte illisible : vérifie que c'est bien du JSON (crochets, guillemets, virgules).";return false}
    const dt=v=>{v=String(v||"").trim();let m=v.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(m)return v;m=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);return m?`${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`:today()};
    const str=(v,max)=>String(v??"").trim().slice(0,max);
    const deja=new Set(S.journal.map(j=>j.date+"|"+(j.description||"").trim()));
    const items=[];let ign=0;
    for(const o of list){if(!o||!str(o.description,5000)){ign++;continue}
      const e={date:dt(o.date),categorie:JCAT.includes(o.categorie)?o.categorie:"Autre",salle:str(o.salle,80),poste:str(o.poste,200),description:str(o.description,5000),duree:Number(o.duree)>0?Math.round(Number(o.duree)):null,ticketId:null};
      const k=e.date+"|"+e.description;if(deja.has(k)){ign++;continue}deja.add(k);items.push(e)}
    if(!items.length){st.textContent=`Rien à importer (${ign} entrée(s) vide(s) ou déjà présente(s)).`;return false}
    try{for(let i=0;i<items.length;i+=400){const b=writeBatch(db);for(const e of items.slice(i,i+400))b.set(doc(collection(db,"journal")),{...e,createdAt:serverTimestamp()});await b.commit()}}
    catch(e){console.error(e);st.textContent=errMsg(e);return false}
    toast(`${items.length} entrée(s) ajoutée(s) au journal${ign?` · ${ign} ignorée(s)`:""}`);return true},{wide:true});
  const go=txt=>{form.querySelector('[name=json]').value=String(txt).replace(/^\uFEFF/,"");form.requestSubmit()};
  form.querySelector("#impjfile").addEventListener("change",async e=>{const f=e.target.files[0];if(f)go(await f.text())});
  form.addEventListener("dragover",e=>e.preventDefault());
  form.addEventListener("drop",async e=>{const f=e.dataTransfer?.files?.[0];if(!f)return;e.preventDefault();go(await f.text())});
  if(preload!=null)go(preload);
}
/* Glisser un fichier .json n'importe où dans le panel = fenêtre d'import (aperçu avant application) */
document.addEventListener("dragover",e=>{if(S.phase==="app"&&!dragId&&!$("#modal").innerHTML&&e.dataTransfer?.types?.includes("Files"))e.preventDefault()});
document.addEventListener("drop",async e=>{if(S.phase!=="app"||dragId||$("#modal").innerHTML)return;const f=e.dataTransfer?.files?.[0];if(!f)return;e.preventDefault();importAll(await f.text())});

async function seed(){
  const batch=writeBatch(db);
  for(const [c,docs] of Object.entries(SEED))for(const [id,data] of Object.entries(docs))batch.set(ref(c,id),{...data,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
  await write(()=>batch.commit(),"Données de départ chargées");
}

/* ---------- Glisser-déposer des chantiers (kanban) ---------- */
let dragId=null;
document.addEventListener("dragstart",e=>{const card=e.target.closest&&e.target.closest(".ch[draggable]");if(!card)return;dragId=card.dataset.id;card.classList.add("dragging");e.dataTransfer.effectAllowed="move";try{e.dataTransfer.setData("text/plain",dragId)}catch(_){}});
document.addEventListener("dragend",()=>{dragId=null;document.querySelectorAll(".ch.dragging").forEach(x=>x.classList.remove("dragging"));document.querySelectorAll(".col.over").forEach(x=>x.classList.remove("over"))});
document.addEventListener("dragover",e=>{if(!dragId)return;const col=e.target.closest&&e.target.closest(".col[data-col]");if(!col)return;e.preventDefault();e.dataTransfer.dropEffect="move";document.querySelectorAll(".col.over").forEach(x=>x!==col&&x.classList.remove("over"));col.classList.add("over")});
document.addEventListener("dragleave",e=>{const col=e.target.closest&&e.target.closest(".col[data-col]");if(col&&!col.contains(e.relatedTarget))col.classList.remove("over")});
document.addEventListener("drop",async e=>{
  const col=e.target.closest&&e.target.closest(".col[data-col]");if(!col||!dragId)return;e.preventDefault();
  const id=dragId,statut=col.dataset.col,c=S.chantiers.find(x=>x.id===id);dragId=null;
  col.classList.remove("over");if(!c||c.statut===statut)return render();
  const avant=c.statut;c.statut=statut;render(); // affichage immédiat
  const ok=await write(()=>updateDoc(ref("chantiers",id),{statut,updatedAt:serverTimestamp()}),`« ${c.titre} » → ${CSTAT[statut][0]}`);
  if(!ok){c.statut=avant;render()}
});

/* ---------- Événements ---------- */
document.addEventListener("click",e=>{
  const g=e.target.closest("[data-go]");if(g){go(g.dataset.go);return}
  const sg=e.target.closest("[data-salle]");if(sg){S.f.parc={q:"",salle:sg.dataset.salle,type:"",os:"",etat:"",suivi:""};go("parc");return}
  const a=e.target.closest("[data-a]");if(!a)return;
  const id=a.dataset.id,find=arr=>S[arr].find(x=>x.id===id);
  switch(a.dataset.a){
    case"newParc":return editParc();case"parc":return editParc(find("parc"));
    case"newJournal":return editJournal();case"journal":return editJournal(find("journal"));
    case"newTicket":return editTicket();case"ticket":return editTicket(find("tickets"));
    case"newChantier":return editChantier();case"chantier":return editChantier(find("chantiers"));
    case"newStock":return editStock();case"stock":return editStock(find("stock"));case"seedStock":return seedStock();
    case"newPret":return editPret();case"pret":return editPret(find("prets"));case"rendre":e.stopPropagation();return rendre(id);
    case"flag":{e.stopPropagation();const p=find("parc"),k=a.dataset.k;if(!p)return;p[k]=!p[k];a.classList.toggle("on",p[k]);a.textContent=p[k]?"✓":"·";
      write(()=>updateDoc(ref("parc",id),{[k]:p[k],updatedAt:serverTimestamp()})).then(ok=>{if(!ok){p[k]=!p[k];scheduleRender()}});return}
    case"qty":{e.stopPropagation();const x=find("stock"),dlt=Number(a.dataset.d);if(!x)return;x.quantite=Number(x.quantite||0)+dlt;const l=$("#list");if(l)l.innerHTML=stockList();
      write(()=>updateDoc(ref("stock",id),{quantite:increment(dlt),updatedAt:serverTimestamp()}));return}
    case"csvStock":return csv("reserve",[...S.stock].sort((a,b)=>String(a.famille).localeCompare(String(b.famille))||String(a.nom).localeCompare(String(b.nom))),[["famille","famille"],["nom","article"],["quantite","quantite"],["seuil","seuil"],["notes","precisions"]]);
    case"csvPrets":return csv("prets",pretsRows(),[["materiel","materiel"],["quantite","quantite"],["emprunteur","emprunteur"],["dateSortie","sorti_le"],["retourPrevu","retour_prevu"],["rendu","rendu"],["dateRetour","rendu_le"],["notes","notes"]]);
    case"import":return importParc();case"importJournal":return importAll();case"importAll":return importAll();case"seed":return seed();case"backup":return backup();
    case"logout":return signOut(auth);
    case"reset":{const em=document.querySelector('#login [name=email]').value.trim();if(!em){$("#lerr").textContent="Saisis d'abord ton e-mail.";return}sendPasswordResetEmail(auth,em).then(()=>$("#lerr").textContent="E-mail de réinitialisation envoyé.").catch(()=>$("#lerr").textContent="Impossible d'envoyer l'e-mail.");return}
    case"logFromParc":{const p=find("parc");$("#modal").innerHTML="";return editJournal({salle:p.salle,poste:p.nom})}
    case"csvParc":return csv("parc",parcRows(),[["nom","nom"],["salle","salle"],["type","type"],["modele","modele"],["os","os"],["etat","etat"],["serie","serie"],["ip","ip"],["veyon","veyon_cle"],["fond","fond_bloque"],["win","version_bloquee"],["notes","notes"]]);
    case"csvJournal":return csv("journal",journalRows(),[["date","date"],["categorie","categorie"],["salle","salle"],["poste","poste"],["description","description"],["duree","duree_min"]]);
    case"csvTickets":return csv("signalements",ticketRows(),[["createdAt","recu_le"],["salle","salle"],["poste","poste"],["categorie","categorie"],["description","description"],["nom","auteur"],["urgence","urgence"],["statut","statut"],["reponse","reponse"],["id","code_suivi"]]);
  }
});
const listFns={parc:parcList,journal:journalList,tickets:ticketList,stock:stockList,prets:pretsList};
document.addEventListener("input",e=>{const fl=e.target.closest("[data-fl]");if(!fl)return;const k=fl.dataset.fl;S.f[k][e.target.name]=e.target.value;const l=$("#list");if(l)l.innerHTML=listFns[k]()});
document.addEventListener("submit",async e=>{
  if(e.target.id!=="login")return;e.preventDefault();
  const d=Object.fromEntries(new FormData(e.target));$("#lerr").textContent="";
  try{await signInWithEmailAndPassword(auth,d.email.trim(),d.password)}catch(err){$("#lerr").textContent="E-mail ou mot de passe incorrect."}
});

/* ---------- Abonnements temps réel ---------- */
let rt=null;
function scheduleRender(){if(rt)return;rt=requestAnimationFrame(()=>{rt=null;
  if($("#modal").innerHTML)return; // ne pas écraser une fenêtre ouverte (rendu à la fermeture)
  const ae=document.activeElement,inFilter=ae&&ae.closest&&ae.closest("[data-fl]");
  if(inFilter){const l=$("#list");if(l){l.innerHTML=listFns[inFilter.dataset.fl]();return}}
  render()})}
function sub(key,q,sortFn){
  const timer=setTimeout(()=>{if(!S.loaded[key]){S.stale=true;scheduleRender()}},10000);
  unsubs.push(onSnapshot(q,{includeMetadataChanges:false},snap=>{
    clearTimeout(timer);S[key]=snap.docs.map(plain);if(sortFn)S[key].sort(sortFn);
    S.loaded[key]=true;S.loaded.all=["parc","journal","tickets","chantiers"].every(k=>S.loaded[k]);S.stale=false;scheduleRender()},
    err=>{clearTimeout(timer);console.error(err);toast(errMsg(err))}));
}
function start(){
  sub("tickets",query(collection(db,"tickets"),orderBy("createdAt","desc"),limit(1000)));
  sub("parc",collection(db,"parc"));
  sub("journal",query(collection(db,"journal"),orderBy("date","desc"),limit(2000)),(x,y)=>String(y.date).localeCompare(String(x.date))||String(y.createdAt).localeCompare(String(x.createdAt)));
  sub("chantiers",collection(db,"chantiers"));
  sub("stock",collection(db,"stock"));
  sub("prets",collection(db,"prets"));
}

if(!configured){S.phase="config";render()}
else onAuthStateChanged(auth,async u=>{
  unsubs.forEach(f=>f());unsubs=[];S.user=u;S.loaded={};
  if(!u){S.phase="login";render();return}
  try{const a=await getDoc(doc(db,"admins",u.uid));S.phase=a.exists()?"app":"denied"}catch(e){S.phase="denied"}
  render();if(S.phase==="app")start();
});
render();
