/* Espresso dial-in coach: pure logic, no DOM, no storage.
   Used by espresso-tracker.html in the browser and by the unit tests in Node.

   A shot is {date, bean, roast, grind, doseIn, yieldOut, timeSec, tasteVal (-3 sour … +3 bitter),
   cremaQ (0–5), rating (0–5), notes}. cfg carries the user's fallback settings
   {targetRatio, tMin, tMax}, used only when the roast level is unknown.

   The coach treats dialing in as a feedback loop: each shot is a measurement, taste and
   shot time give the sign of the error, and the grind is the actuator. Sour shots set an
   upper bound on the grind, bitter shots a lower bound. Until both exist, the step size adapts
   (secant estimate or step doubling, see approachStep); once both exist the next grind is
   their midpoint (bisection), so the bracket halves with every shot. */
(function(root){
'use strict';

const TASTE_LABELS={'-3':'Very sour','-2':'Sour','-1':'Slightly sour','0':'Balanced','1':'Slightly bitter','2':'Bitter','3':'Very bitter'};
function tasteLabel(v){return TASTE_LABELS[String(Math.round(v==null?0:v))]||'Balanced'}

function diagnose(s,target,win){
  const ratio = s.yieldOut/s.doseIn;
  const flow = s.yieldOut/s.timeSec;
  let score=0;
  const signals=[];
  const tv=s.tasteVal!=null?s.tasteVal:0;
  if(tv<=-1){score+=tv;signals.push(tasteLabel(tv)+' → under-extraction')}
  else if(tv>=1){score+=tv;signals.push(tasteLabel(tv)+' → over-extraction')}
  if(s.cremaQ<=1){score-=1;signals.push('Pale, coarse crema → flow too fast')}
  if(s.cremaQ>=4){score+=0.5;signals.push('Very dark/spotted crema → possibly too fine')}
  if(s.timeSec < win[0]){score-=1;signals.push('Shot time below window ('+win[0]+'s) → too coarse')}
  if(s.timeSec > win[1]){score+=1;signals.push('Shot time above window ('+win[1]+'s) → too fine')}

  let cls, cls_l, fix, tips=[];
  if(score<=-1){
    cls='under'; cls_l='Under-extraction';
    fix='Grind finer — lower the dial by ~0.25 ('+fmtGrind(s.grind)+' → '+fmtGrind(s.grind-0.25)+')';
    tips=['Keep dose ('+s.doseIn+' g) and target yield ('+Math.round(s.doseIn*target)+' g) constant.',
          'Finer = more resistance → time rises, sourness fades, crema gets finer.',
          'Change only the grind so you can attribute the effect cleanly.'];
  } else if(score>=1){
    cls='over'; cls_l='Over-extraction';
    fix='Grind coarser — raise the dial by ~0.25 ('+fmtGrind(s.grind)+' → '+fmtGrind(s.grind+0.25)+')';
    tips=['Keep dose and target yield constant.',
          'Coarser = faster flow → bitterness drops.',
          'If still bitter, check for over-dosing or an uneven, over-tamped puck.'];
  } else {
    cls='ok'; cls_l='Balanced';
    fix='In the green zone — keep the setting ✔';
    tips=['Save this as a bean profile (give it a high star rating).',
          'For fine-tuning, vary temperature ±1 °C or the ratio slightly.'];
  }
  return {ratio,flow,cls,cls_l,fix,tips,signals};
}
function fmtGrind(g){return (Math.round(g*100)/100).toString()}
function fmtNum(x){return (Math.round(x*100)/100).toString()}


function round05(x){return Math.round(x/0.05)*0.05}
// roast-aware shot-time window (light runs longer, dark shorter); unknown → user fallback
function shotWindow(s,cfg){
  cfg=cfg||{};
  const r=(s&&s.roast)?s.roast:'unknown';
  if(r==='unknown') return [cfg.tMin||25, cfg.tMax||32];
  const sp=ESPRESSO_KB.ratioByRoast[r];
  return (sp&&sp.time)?sp.time:[cfg.tMin||25,cfg.tMax||32];
}
function exScore(s,cfg){
  let e = (s.tasteVal!=null ? s.tasteVal : (s.taste==='sour'?-2:s.taste==='bitter'?2:0));
  if(s.cremaQ<=1)e-=0.6; else if(s.cremaQ>=4)e+=0.4;
  const w=shotWindow(s,cfg);
  if(s.timeSec<w[0])e-=0.6; else if(s.timeSec>w[1])e+=0.6;
  return e;
}
// first-try bean lookup: known coffees + descriptor heuristics → roast level
function lookupBean(name){
  const q=(name||'').toLowerCase().trim(); if(!q) return null;
  for(const e of ESPRESSO_KB.beanLibrary){ if(e.keywords.some(k=>q.includes(k))) return {name:e.name, roast:e.roast, matched:true}; }
  if(/\b(dark|scuro|forte|intenso|napoletano|italian roast|french roast)\b/.test(q)) return {name:name, roast:'dark', matched:false};
  if(/\b(light|blonde|nordic|single origin|filter|breakfast|geisha|gesha|washed)\b/.test(q)) return {name:name, roast:'light', matched:false};
  return null;
}
function exState(s,cfg){const e=exScore(s,cfg);return e<=-1?'under':e>=1?'over':'balanced'}

/* ===========================================================
   ESPRESSO KNOWLEDGE BASE  (data — edit this to teach the coach)
   Each rule: when() predicate over signals → diagnosis + ranked
   corrections + rationale + cited source + confidence. The engine
   below is generic; adding knowledge means adding a rule object.
   =========================================================== */
const ESPRESSO_KB = {
  version: '1.0',
  // flow-rate thresholds (g/s) used by defect detection
  flow: { chokeBelow: 0.6, gusherAbove: 2.6, ideal: [1.0, 2.2] },
  // causal model — what a lever change does (shown as "Expected")
  effects: {
    grindFiner:   ['time ↑', 'extraction ↑', 'body ↑', 'acidity ↓'],
    grindCoarser: ['time ↓', 'extraction ↓', 'acidity ↑', 'bitterness ↓'],
    yieldLonger:  ['extraction ↑', 'strength ↓'],
    yieldShorter: ['extraction ↓', 'strength ↑']
  },
  // roast-level modifiers (advisory, surfaced when relevant)
  roast: {
    light:  'Light roasts are dense and hard to extract — they lean sour, so they usually want a finer grind and a slightly longer ratio.',
    medium: '',
    dark:   'Dark roasts are soluble and extract fast — they lean bitter, so they usually want a coarser grind and a slightly shorter ratio.',
    unknown:''
  },
  // research-based starting points by roast (ratio + shot-time window), then adapted per bean.
  // Light = denser/less soluble → longer ratio & longer shot raises extraction;
  // Dark = porous/very soluble → shorter ratio & shorter shot avoids bitterness.
  // The 25–32 s "rule" is only a medium-roast convention — it follows from grind, not a fixed law.
  // (Complete Home Barista, Clive Coffee, 1Zpresso, Stark Insider)
  ratioByRoast: {
    light:   {default:2.5, range:[2.2,3.0], time:[28,38]},
    medium:  {default:2.1, range:[1.9,2.4], time:[25,32]},
    dark:    {default:1.9, range:[1.7,2.1], time:[22,30]},
    unknown: {default:2.0, range:[1.8,2.4], time:[25,32]}
  },
  // first-try lookup: known coffees → typical roast level (confirm on the bag).
  // matched by substring; falls back to descriptor heuristics in lookupBean().
  beanLibrary: [
    {keywords:['plums','plum'], name:'Plums Kaffee Espresso', roast:'medium'},
    {keywords:['super crema'], name:'Lavazza Super Crema', roast:'medium'},
    {keywords:['crema e gusto'], name:'Lavazza Crema e Gusto', roast:'dark'},
    {keywords:['qualità rossa','qualita rossa','rossa'], name:'Lavazza Qualità Rossa', roast:'medium'},
    {keywords:['qualità oro','qualita oro','lavazza oro'], name:'Lavazza Qualità Oro', roast:'medium'},
    {keywords:['lavazza espresso','caffè espresso','caffe espresso','espresso italiano'], name:'Lavazza Espresso', roast:'medium'},
    {keywords:['lavazza'], name:'Lavazza (blend)', roast:'medium'},
    {keywords:['illy intenso'], name:'Illy Intenso', roast:'dark'},
    {keywords:['illy classico','illy classic'], name:'Illy Classico', roast:'medium'},
    {keywords:['illy'], name:'Illy', roast:'medium'},
    {keywords:['segafredo intermezzo'], name:'Segafredo Intermezzo', roast:'dark'},
    {keywords:['segafredo'], name:'Segafredo', roast:'dark'},
    {keywords:['kimbo'], name:'Kimbo (Napoletano)', roast:'dark'},
    {keywords:['starbucks'], name:'Starbucks Espresso Roast', roast:'dark'},
    {keywords:['dallmayr'], name:'Dallmayr', roast:'medium'},
    {keywords:['hausbrandt'], name:'Hausbrandt', roast:'dark'},
    {keywords:['melitta'], name:'Melitta', roast:'medium'}
  ],
  // diagnostic rules, evaluated against extracted signals
  rules: [
    {
      id:'data.no-grind', label:'Missing grind data', act:'need-grind',
      priority:100, confidence:1,
      when:(s)=> s.grind==null && s.exState!=='balanced',
      rationale:'The grind is the dominant lever for extraction; without recording it the next step can only be guessed.',
      source:'Hoffmann, “How to Make the Best Espresso” (2020)'
    },
    {
      id:'state.dialed-in', label:'Dialed in', act:'hold-optimum',
      priority:95, confidence:.95,
      when:(s)=> s.exState==='balanced' && s.rating>=4,
      rationale:'Balanced flavour with a high rating is a locked-in recipe; further change only adds variance.',
      source:'SCA Brewing Best Practices'
    },
    {
      id:'flow.choke', label:'Choked shot', act:'choke',
      priority:92, confidence:.9,
      when:(s)=> s.grind!=null && s.flow < ESPRESSO_KB.flow.chokeBelow && s.timeVsWindow==='above',
      rationale:'Very low flow with an over-long shot means the puck is throttling the pump — the grind is far too fine (or the basket is clogged). Open the grind clearly rather than nudging.',
      source:'Rao, “The Professional Barista’s Handbook” (2008)'
    },
    {
      id:'defect.channeling', label:'Suspected channeling', act:'prep',
      priority:90, confidence:.85,
      when:(s,c)=> s.notes.includes('channel') ||
        (s.timeVsWindow==='below' && s.taste==='sour' && s.grind!=null &&
         c.best && c.best.grind!=null && s.grind <= c.best.grind + 1e-9),
      rationale:'A fast, sour shot at a grind already as fine as a known-good one points to water tunnelling through the puck, not to the grind. Fix distribution and tamp before grinding finer.',
      source:'Barista Hustle, “Espresso Distribution & Channelling”'
    },
    {
      id:'ratio.off-target', label:'Ratio off target', act:'ratio',
      priority:80, confidence:.9,
      // only adjust the ratio in a direction that doesn't fight the taste:
      // never shorten a sour (under) shot, never lengthen a bitter (over) shot.
      when:(s)=> Math.abs(s.ratioErr) >= 0.2
                 && !(s.ratioErr>0 && s.exState==='under')
                 && !(s.ratioErr<0 && s.exState==='over'),
      rationale:'Brew ratio sets strength and overall extraction; lock it to target before fine-tuning the grind — but only when that move also helps the current taste, never against it.',
      source:'Hoffmann (2020); Rao (2008)'
    },
    {
      id:'extraction.under', label:'Under-extraction', act:'grind',
      priority:60, confidence:.9,
      when:(s)=> s.exState==='under',
      rationale:'Sour, thin, fast shots have too few solubles dissolved. A finer grind raises bed resistance and contact, lifting extraction and taming acidity.',
      source:'Rao (2008); SCA Coffee Standards'
    },
    {
      id:'extraction.over', label:'Over-extraction', act:'grind',
      priority:60, confidence:.9,
      when:(s)=> s.exState==='over',
      rationale:'Bitter, harsh, slow shots have pulled too much. A coarser grind speeds flow and backs off extraction.',
      source:'Rao (2008); SCA Coffee Standards'
    },
    {
      id:'state.confirm', label:'Balanced — confirm it', act:'confirm',
      priority:50, confidence:.8,
      when:(s)=> s.exState==='balanced' && s.rating<4,
      rationale:'Flavour is balanced but not yet rated great; reproduce the exact setting to confirm consistency before declaring a recipe.',
      source:'SCA Brewing Best Practices'
    }
  ]
};

/* ---------- Adaptive brew-ratio target ---------- */
function clamp(x,lo,hi){return Math.max(lo,Math.min(hi,x))}
function latestRoast(hist){for(let i=hist.length-1;i>=0;i--){if(hist[i].roast)return hist[i].roast}return 'unknown'}
// Roast sets the starting target; results adapt it within the roast's range.
function adaptiveTarget(hist, roastOverride, cfg){
  cfg=cfg||{};
  const roast = roastOverride || latestRoast(hist||[]) || 'unknown';
  const spec = ESPRESSO_KB.ratioByRoast[roast] || ESPRESSO_KB.ratioByRoast.unknown;
  let base = roast==='unknown' ? (cfg.targetRatio||2.0) : spec.default;
  let lo=spec.range[0], hi=spec.range[1];
  if(roast==='unknown'){ lo=Math.min(lo,base-0.2); hi=Math.max(hi,base+0.2); }
  const evid=(hist||[]).filter(s=>s.grind!=null);
  const best=(hist||[]).filter(s=>exState(s,cfg)==='balanced'&&(s.rating||0)>=4)
    .slice().sort((a,b)=>(b.rating||0)-(a.rating||0))[0];
  let target=base, source=(roast==='unknown'?'default ratio (no roast set)':roast+' roast default');
  if(best){
    target=clamp(best.yieldOut/best.doseIn, lo-0.1, hi+0.1);
    source='learned from your best shot';
  } else if(evid.length>=2){
    const recent=evid.slice(-4);
    const sour=recent.filter(s=>exState(s,cfg)==='under').length;
    const bitter=recent.filter(s=>exState(s,cfg)==='over').length;
    if(sour-bitter>=2){ target=clamp(base+0.15,lo,hi); source=roast+' roast · nudged longer (kept tasting sour)'; }
    else if(bitter-sour>=2){ target=clamp(base-0.15,lo,hi); source=roast+' roast · nudged shorter (kept tasting bitter)'; }
  }
  target=Math.round(target*20)/20;
  return {target, range:[lo,hi], roast, source, base};
}

/* ---------- Inference engine (generic — consumes the KB) ---------- */
function buildCtx(hist,cfg){
  const L=hist[hist.length-1];
  let roast='unknown'; for(let i=hist.length-1;i>=0;i--){if(hist[i].roast){roast=hist[i].roast;break}}
  const ti=adaptiveTarget(hist, roast, cfg);
  const target=ti.target;
  const win=shotWindow({roast},cfg);
  const comp=hist.filter(s=>s.grind!=null && s.doseIn===L.doseIn && Math.abs(s.yieldOut/s.doseIn-target)<0.3);
  const sourG=comp.filter(s=>exState(s,cfg)==='under').map(s=>s.grind);
  const bitterG=comp.filter(s=>exState(s,cfg)==='over').map(s=>s.grind);
  const best=hist.filter(s=>exState(s,cfg)==='balanced'&&(s.rating||0)>=4)
    .slice().sort((a,b)=>(b.rating||0)-(a.rating||0))[0]||null;
  // comparable shots in order, as (grind, error) samples for the step-size logic
  const trend=comp.map(s=>({grind:s.grind, e:exScore(s,cfg), tv:s.tasteVal, state:exState(s,cfg)}));
  return {target, targetInfo:ti, tMin:win[0], tMax:win[1],
    bounds:{lower:bitterG.length?Math.max(...bitterG):null, upper:sourG.length?Math.min(...sourG):null},
    best, roast, trend, stepMode:(cfg&&cfg.stepMode)||'adaptive'};
}
function extractSignals(L,ctx,cfg){
  const ratio=L.yieldOut/L.doseIn, flow=L.yieldOut/L.timeSec;
  return {
    L, taste:L.taste, cremaQ:L.cremaQ, rating:L.rating||0, grind:L.grind,
    time:L.timeSec, dose:L.doseIn, yield:L.yieldOut, ratio, ratioErr:ratio-ctx.target, flow,
    timeVsWindow: L.timeSec<ctx.tMin?'below':L.timeSec>ctx.tMax?'above':'in',
    exScore:exScore(L,cfg), exState:exState(L,cfg), notes:(L.notes||'').toLowerCase(),
    bounds:ctx.bounds, best:ctx.best, roast:ctx.roast
  };
}
/* Step size while the optimum is not yet bracketed (all evidence on one side).
   Borrowed from 1-D root finding / line search:
   - secant: two shots on the same side whose error shrank give a slope estimate (error per grind
     step); extrapolate to where the error would reach zero. Safeguarded to [STEP_MIN, 3× last step].
   - expansion: if the error did not shrink (the taste scale saturates at ±3, so the slope is
     unknown), double the last step, like the bracketing phase of a line search.
   - if the error shrank but the earlier shot was saturated, the secant would overestimate the
     step, so the step is halved instead.
   - otherwise (first shot on this side): a base step that is larger for larger errors.
   Once a sour and a bitter shot exist, bisection takes over (see computeGrindMove). */
const STEP_MIN=0.1, STEP_MAX=0.8;
function approachStep(sig,ctx,dir){
  const base=Math.abs(sig.exScore)>=2?0.2:0.1;
  if(ctx.stepMode==='fixed') return {step:base, why:dir};
  const t=ctx.trend||[], b=t[t.length-1], a=t[t.length-2];
  const d=dir==='finer'?-1:1;
  if(!a||!b||b.grind!==sig.grind||a.state!==b.state||b.state==='balanced') return {step:base, why:dir};
  const prev=(b.grind-a.grind)*d;                   // last step, positive if it went this way
  if(!(prev>1e-9)) return {step:base, why:dir};
  const improving=Math.abs(b.e)<Math.abs(a.e)-0.25;
  const saturated=x=>Math.abs(x.tv)>=3;            // ±3 is the end of the taste scale
  if(improving && !saturated(a) && !saturated(b)){
    const slope=(b.e-a.e)/(b.grind-a.grind);       // error change per grind unit
    const raw=Math.abs(b.e/slope);
    return {step:clamp(raw,STEP_MIN,Math.min(STEP_MAX,3*prev)), why:'secant', prev, raw};
  }
  // error shrank but the earlier shot was off the scale: the true slope is unknown and the
  // secant would overshoot, so slow down instead (half the last step, at least the base step)
  if(improving) return {step:clamp(prev/2,base,STEP_MAX), why:dir, prev};
  return {step:clamp(2*prev,base,STEP_MAX), why:'expand', prev};
}
function computeGrindMove(sig,ctx,force,size){
  const g=sig.grind, lower=ctx.bounds.lower, upper=ctx.bounds.upper;
  let next=null, why='', step=null, info=null;
  if(force){const st=size==='large'?0.3:0.15;next=round05(g+(force==='coarser'?st:-st));why=force;}
  else if(lower!=null&&upper!=null&&lower<upper){next=round05((lower+upper)/2);why='bracket';}
  else if(upper!=null&&lower==null){info=approachStep(sig,ctx,'finer');step=info.step;next=round05(Math.min(g,upper)-step);why=info.why;}
  else if(lower!=null&&upper==null){info=approachStep(sig,ctx,'coarser');step=info.step;next=round05(Math.max(g,lower)+step);why=info.why;}
  else if(sig.exState==='under'){next=round05(g-0.1);why='finer';}
  else if(sig.exState==='over'){next=round05(g+0.1);why='coarser';}
  if(next!=null) next=Math.max(0,round05(next));
  return {next, why, step, info, bounds:{lower,upper,current:g,next}};
}
function resolve(rule,sig,ctx){
  const L=sig.L, target=ctx.target, roastNote=ESPRESSO_KB.roast[sig.roast]||'';
  switch(rule.act){
    case 'need-grind':
      return {state:sig.exState,headline:'Record the grind setting',param:null,
        fix:'Add the grind setting to your next shot — then I can compute the exact next step.',
        reasons:[rule.rationale],progress:40};
    case 'hold-optimum':
      return {state:'optimum',headline:'Optimum reached',param:null,
        fix:'Keep this setting exactly — it is your recipe for this bean.',
        reasons:[rule.rationale,'Saved under Bean Profiles — just reproduce it.'],progress:100};
    case 'confirm':
      return {state:'balanced',headline:'Almost there — confirm it',param:null,
        fix:'Tastes balanced. Reproduce the setting and rate again; a 4–5★ shot makes it officially your recipe.',
        reasons:[rule.rationale],progress:85,bounds:{lower:ctx.bounds.lower,upper:ctx.bounds.upper,current:L.grind,next:null}};
    case 'ratio':{
      const ny=Math.round(L.doseIn*target), longer=sig.ratioErr<0;
      return {state:sig.exState,headline:'Lock the ratio first',param:'Yield',from:L.yieldOut+' g',to:ny+' g',
        held:['Dose '+L.doseIn+' g','Grind '+(L.grind!=null?fmtGrind(L.grind):'–')],
        fix:'Pull the yield to '+ny+' g (target 1:'+target+'), grind unchanged.',
        reasons:[rule.rationale,'Currently 1:'+fmtNum(sig.ratio)+', target 1:'+target+'.'],
        progress:50, move:longer?'yieldLonger':'yieldShorter'};
    }
    case 'prep':
      return {state:'channeling',headline:'Likely channeling — fix the puck, not the grind',param:null,
        fix:'Keep the grind the same. Improve prep: WDT / stir to break clumps, distribute level, tamp flat and consistent.',
        reasons:[rule.rationale,'If the next shot is still fast & sour with clean prep, then grind finer.'],progress:50,
        bounds:{lower:ctx.bounds.lower,upper:ctx.bounds.upper,current:L.grind,next:null}};
    case 'choke':{
      const m=computeGrindMove(sig,ctx,'coarser','large');
      return {state:'over',headline:'Choked shot — open the grind',param:'Grind',from:fmtGrind(L.grind),to:fmtGrind(m.next),
        held:['Dose '+L.doseIn+' g','Yield '+L.yieldOut+' g'],
        fix:'Grind '+fmtGrind(L.grind)+' → '+fmtGrind(m.next)+' (clearly coarser). Also check the basket isn’t clogged.',
        reasons:[rule.rationale],progress:25,bounds:m.bounds,move:'grindCoarser'};
    }
    case 'grind':{
      const m=computeGrindMove(sig,ctx,null,null);
      if(m.next==null||m.next===L.grind)
        return {state:sig.exState,headline:'Inside the optimum corridor',param:null,
          fix:'The ideal grind is essentially '+(L.grind!=null?fmtGrind(L.grind):'your current setting')+'. Reproduce it and keep puck prep tidy.',
          reasons:['Your shots already bracket the optimum tightly.','Steps below the grinder’s resolution barely move the needle.'],
          progress:88,bounds:m.bounds};
      const dir=m.next<L.grind?'finer':'coarser';
      const reasons=[];
      if(m.why==='bracket')reasons.push('You have bracketed the optimum (between '+fmtGrind(ctx.bounds.lower)+' and '+fmtGrind(ctx.bounds.upper)+') — halving the gap avoids overshoot.');
      if(m.why==='secant')reasons.push('The last two shots got less '+(sig.exState==='under'?'sour':'bitter')+' as you went '+dir+' — extrapolating that trend puts balanced about '+fmtGrind(m.step)+' further, so the step is sized to land there.');
      if(m.why==='expand')reasons.push('Still just as '+(sig.exState==='under'?'sour':'bitter')+' after a '+fmtGrind(m.info.prev)+' step — doubling the step to '+fmtGrind(m.step)+' to find the turning point faster (capped at '+STEP_MAX+').');
      reasons.push(rule.rationale);
      reasons.push('Shot time follows the grind — it will move '+(dir==='finer'?'up':'down')+' automatically.');
      if(roastNote && ((sig.roast==='light'&&dir==='finer')||(sig.roast==='dark'&&dir==='coarser'))) reasons.push(roastNote);
      reasons.push('Change only the grind, keep everything else the same.');
      if(ctx.best&&ctx.best.grind!=null)reasons.push('Best shot so far: grind '+fmtGrind(ctx.best.grind)+' · '+ctx.best.doseIn+'→'+ctx.best.yieldOut+' g · '+ctx.best.timeSec+' s ('+'★'.repeat(ctx.best.rating)+').');
      const prog=Math.abs(sig.exScore)>=3?35:Math.abs(sig.exScore)>=2?52:66;
      return {state:sig.exState,headline:sig.exState==='under'?'Under-extraction — a touch finer':'Over-extraction — a touch coarser',
        param:'Grind',from:fmtGrind(L.grind),to:fmtGrind(m.next),
        held:['Dose '+L.doseIn+' g','Yield '+L.yieldOut+' g (1:'+target+')'],
        fix:'Grind '+fmtGrind(L.grind)+' → '+fmtGrind(m.next)+' ('+dir+'), everything else the same.',
        reasons,progress:prog,bounds:m.bounds,move:dir==='finer'?'grindFiner':'grindCoarser'};
    }
  }
  return {state:sig.exState,headline:'Keep going',param:null,fix:'Log another shot to refine the recommendation.',reasons:[],progress:50};
}
// Recommend the next step for one bean. hist = that bean's shots, oldest first.
function coach(hist,cfg){
  if(!hist||!hist.length) return null;
  const L=hist[hist.length-1];
  const ctx=buildCtx(hist,cfg);
  const sig=extractSignals(L,ctx,cfg);
  const fired=ESPRESSO_KB.rules
    .filter(r=>{try{return r.when(sig,ctx)}catch(e){return false}})
    .sort((a,b)=>(b.priority*b.confidence)-(a.priority*a.confidence));
  const top=fired[0];
  if(!top) return {count:hist.length,state:sig.exState,headline:'Keep going',param:null,
    fix:'Log another shot to refine the recommendation.',reasons:[],progress:50};
  const rec=resolve(top,sig,ctx);
  return Object.assign(rec,{
    count:hist.length,
    diagnosis:top.label, source:top.source,
    ratioTarget: ctx.targetInfo,
    effects: rec.move ? ESPRESSO_KB.effects[rec.move] : null,
    alternates: fired.slice(1,3).map(r=>r.label),
    trace: fired.map(r=>r.id)
  });
}


function startingRecipe(roast){
  const sp=ESPRESSO_KB.ratioByRoast[roast]||ESPRESSO_KB.ratioByRoast.unknown;
  return {roast, ratio:sp.default, time:sp.time, dose:18, yield:Math.round(18*sp.default)};
}

const api={ESPRESSO_KB,TASTE_LABELS,tasteLabel,diagnose,fmtGrind,fmtNum,round05,clamp,shotWindow,exScore,exState,
  lookupBean,latestRoast,adaptiveTarget,buildCtx,extractSignals,approachStep,computeGrindMove,resolve,coach,startingRecipe,STEP_MIN,STEP_MAX};
if(typeof module!=='undefined'&&module.exports) module.exports=api; else root.EspressoCoach=api;
})(typeof globalThis!=='undefined'?globalThis:this);
