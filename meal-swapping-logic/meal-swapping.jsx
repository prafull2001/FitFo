/* ============================================================================
   Meal swapping logic — client nutrition screen
   Extracted from Ethan's coaching app prototype so the FitFo team can reuse
   the meal-plan + swap model.

   What this gives you:
   - MEAL_DB: per-slot meal pools (breakfast / lunch / dinner / snack), each
     meal with kcal + macros, ingredient list, and a short recipe.
   - MealSlot: one planned meal per slot with three swap paths:
       1. "Swap recipe" cycles to the next meal in the slot's pool.
       2. "Choose my own" lists every alternate in the pool with macros,
          pick one directly.
       3. Inline ingredient editing (quantities, add/remove rows) without
          changing the planned meal.
   - Nutrition: the screen. Tracks logged state per slot, sums consumed
     kcal/macros (planned slots + custom-logged foods), renders macro rings
     against targets, persists everything per-day.
   - CustomFood: "log a food yourself" fallback with rough macros.
   - NutritionCheckin: end-of-day 1-5 nutrition check-in the coach adjusts
     targets from.

   Key behaviors worth keeping when porting:
   - Swapping a meal un-logs the slot (onLogged(false) inside setMeal) so a
     swap after logging forces an explicit re-log of the new meal.
   - meal_logged analytics fire ONCE per slot per day no matter how many
     times a slot is swapped and re-logged (see trackMealOnce + `tracked`).
   - setIdx / setLogged use functional state updates because a swap fires
     onIdx() then onLogged() back to back; reading stale state there was a
     real bug ("swap does nothing").
   - State persists to localStorage under a per-day key ("meals-" + todayKey)
     so tab switches and reloads never lose logged meals, and every day
     starts fresh automatically.
   - Calorie target reads a coach/weekly-adjust override from storage first
     (getKcalTarget), falling back to the static plan target.

   Dependencies: React (useState/useEffect) + className-based styling. The
   LS / todayKey / track helpers below are included so this file stands
   alone; swap `track` for the real analytics client when integrating.
   ========================================================================== */

const { useState, useEffect } = React;

/* ---- storage + date helpers ---- */
const LS = {
  get(k, d){ try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
};
const todayKey = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0"); };

/* Fire-and-forget event tracking. Never throws, never awaited in render paths.
   Replace with the real analytics client on integration. */
const track = (name, props) => { try { console.log("[track]", name, props || {}); } catch(_){} };

/* ---- meal database: one pool per slot ---- */
const MEAL_DB = {
  breakfast: [
    { id:"b1", nm:"Greek yogurt & berry bowl", kcal:320, p:31, c:38, f:4, tags:["high protein","no cook"],
      ings:[{q:"1.25 cup", it:"nonfat Greek yogurt"},{q:"1 cup", it:"mixed berries"},{q:"1 tbsp", it:"honey"}],
      recipe:"Spoon yogurt into a bowl, top with berries, drizzle honey." },
    { id:"b2", nm:"Egg & spinach scramble", kcal:300, p:30, c:18, f:12, tags:["low carb"],
      ings:[{q:"2", it:"whole eggs"},{q:"3", it:"egg whites"},{q:"1 cup", it:"spinach"}],
      recipe:"Scramble eggs and whites with spinach over medium heat." },
    { id:"b3", nm:"Protein oats", kcal:340, p:29, c:45, f:6, tags:["quick"],
      ings:[{q:"1/2 cup", it:"dry oats"},{q:"1 scoop", it:"whey"},{q:"1", it:"banana"}],
      recipe:"Cook oats, stir in whey off heat, top with banana." },
  ],
  lunch: [
    { id:"l1", nm:"Chicken, rice & greens", kcal:540, p:45, c:55, f:12, tags:["meal prep"],
      ings:[{q:"6 oz", it:"grilled chicken"},{q:"1 cup", it:"cooked rice"},{q:"2 cup", it:"mixed greens"}],
      recipe:"Grill chicken, serve over rice with greens and a drizzle of olive oil." },
    { id:"l2", nm:"Turkey & sweet potato", kcal:520, p:44, c:50, f:13, tags:["gluten free"],
      ings:[{q:"6 oz", it:"lean turkey"},{q:"1 medium", it:"sweet potato"},{q:"1 cup", it:"broccoli"}],
      recipe:"Roast sweet potato, brown turkey, steam broccoli." },
  ],
  dinner: [
    { id:"d1", nm:"Salmon, quinoa & asparagus", kcal:560, p:42, c:40, f:22, tags:["omega-3"],
      ings:[{q:"6 oz", it:"salmon"},{q:"3/4 cup", it:"cooked quinoa"},{q:"1 cup", it:"asparagus"}],
      recipe:"Bake salmon, serve over quinoa with roasted asparagus." },
    { id:"d2", nm:"Lean beef & potato bowl", kcal:580, p:46, c:48, f:20, tags:["high protein"],
      ings:[{q:"6 oz", it:"90/10 ground beef"},{q:"1 medium", it:"potato"},{q:"1 cup", it:"peppers"}],
      recipe:"Brown beef, roast potato and peppers, combine into a bowl." },
  ],
  snack: [
    { id:"s1", nm:"Whey shake", kcal:160, p:30, c:6, f:2, tags:["quick"],
      ings:[{q:"1 scoop", it:"whey"},{q:"1 cup", it:"water or almond milk"}],
      recipe:"Blend or shake until smooth." },
    { id:"s2", nm:"Cottage cheese & pineapple", kcal:200, p:24, c:18, f:4, tags:["no cook"],
      ings:[{q:"1 cup", it:"low-fat cottage cheese"},{q:"1/2 cup", it:"pineapple"}],
      recipe:"Combine and eat." },
  ],
};
const SLOT_META = { breakfast:{label:"Breakfast",ic:"🌅"}, lunch:{label:"Lunch",ic:"☀️"}, dinner:{label:"Dinner",ic:"🌙"}, snack:{label:"Snack",ic:"🍎"} };

/* ---- one meal slot: planned meal + swap paths + logging ---- */
function MealSlot({ slot, idx, logged, onIdx, onLogged }) {
  const list = MEAL_DB[slot];
  const [showRecipe, setShowRecipe] = useState(false);
  const [showAlts, setShowAlts] = useState(false);
  const [ings, setIngs] = useState(list[idx].ings);
  const meal = list[idx];
  const meta = SLOT_META[slot];
  const setMeal = (i) => { onIdx(i); setIngs(MEAL_DB[slot][i].ings); setShowAlts(false); onLogged(false); };
  const swap = () => setMeal((idx + 1) % list.length);
  const alts = list.map((m, i) => ({ m, i })).filter(x => x.i !== idx);
  return (
    <div className={"slot" + (logged ? " logged" : "")}>
      <div className="slot-h">
        <span className="nm">{meta.ic} {meta.label}{logged && <span className="tag pos" style={{marginLeft:2}}>logged</span>}</span>
        <span className="mac">{meal.kcal} kcal · {meal.p}P/{meal.c}C/{meal.f}F</span>
      </div>
      <div className="planned">
        <div className="pnm">{meal.nm}</div>
        <div className="pd">{meal.tags.join(" · ")}</div>
        <div className="rowlinks">
          <button onClick={()=>setShowRecipe(s=>!s)}>{showRecipe ? "Hide recipe" : "Recipe"}</button>
          <button onClick={swap}>Swap recipe</button>
          {alts.length>0 && <button className="dimlink" onClick={()=>setShowAlts(s=>!s)}>Choose my own</button>}
        </div>
        {showRecipe && (
          <div className="ings">
            {ings.map((ig, i) => (
              <div className="ing" key={i}>
                <input className="q" value={ig.q} onChange={e=>setIngs(ings.map((x,j)=>j===i?{...x,q:e.target.value}:x))} />
                <input value={ig.it} onChange={e=>setIngs(ings.map((x,j)=>j===i?{...x,it:e.target.value}:x))} />
                <button className="x" onClick={()=>setIngs(ings.filter((_,j)=>j!==i))}>×</button>
              </div>
            ))}
            <button className="addlink" onClick={()=>setIngs([...ings,{q:"",it:""}])}>+ Add ingredient</button>
            <div className="recipe-txt">{meal.recipe}</div>
          </div>
        )}
        {showAlts && (
          <div className="ings">
            {alts.map(({m, i}) => (
              <div className="alt" key={m.id}>
                <div><div className="an">{m.nm}</div><div className="am">{m.kcal} kcal · {m.p}P/{m.c}C/{m.f}F</div></div>
                <button className="btn ghost sm" onClick={()=>setMeal(i)}>Use this</button>
              </div>
            ))}
          </div>
        )}
        <div style={{height:10}} />
        <button className="btn sm" style={{width:"100%"}} disabled={logged} onClick={()=>onLogged(true)}>{logged ? "✓ Logged" : "Log this meal"}</button>
      </div>
    </div>
  );
}

/* ---- end-of-day nutrition check-in: nutrition 1-5, fullness, anything off ---- */
function NutritionCheckin() {
  const mealsKey = "meals-" + todayKey();
  const [rate, setRate] = useState(0);
  const [full, setFull] = useState(0);
  const [off, setOff] = useState("");
  const [done, setDone] = useState(() => { const s = LS.get(mealsKey, null); return !!(s && s.checkin); });
  const submit = () => {
    const s = LS.get(mealsKey, null) || {};
    LS.set(mealsKey, { ...s, checkin: { rate, full, off } });
    track("checkin_completed", { kind:"nutrition", rate, full, off });
    setDone(true);
  };
  if (done) return <div className="card"><div className="note pos">✓ Nutrition check-in logged. Your coach adjusts targets from this.</div></div>;
  return (
    <div className="card">
      <div className="card-h"><div><h3>How was today's food?</h3><div className="sub">End-of-day nutrition check-in.</div></div><span className="tag">Daily</span></div>
      <div className="field"><label>How is nutrition today?</label><Scale value={rate} onChange={setRate} lo="Struggled" hi="Nailed it" /></div>
      <div className="field"><label>How full did it keep you?</label><Scale value={full} onChange={setFull} lo="Hungry" hi="Very full" /></div>
      <div className="field"><label>Anything feeling off? <span className="faint">(optional)</span></label>
        <input className="input" placeholder="Cravings at night, bloated, low appetite…" value={off} onChange={e=>setOff(e.target.value)} /></div>
      <button className="btn" disabled={!rate || !full} onClick={submit}>Send nutrition check-in</button>
    </div>
  );
}

const NUTRI_TARGET = { kcal:2150, p:185, c:210, f:65 };
/* Live calorie target: weekly-adjust / coach override in storage, falling back to the static plan target. */
const getKcalTarget = () => { const t = Number(LS.get("kcal-target-self", 0)); return t > 0 ? t : NUTRI_TARGET.kcal; };

/* ---- the nutrition screen ---- */
function Nutrition() {
  const slotKeys = ["breakfast","lunch","dinner","snack"];
  const mealsKey = "meals-" + todayKey();
  /* Today's meal state persists to LS so tab switches never lose logged meals. */
  const [slots, setSlots] = useState(() => { const s = LS.get(mealsKey, null); return (s && s.slots && s.slots.length === 4) ? s.slots : slotKeys.map(() => ({ idx:0, logged:false })); });
  const [custom, setCustom] = useState(() => { const s = LS.get(mealsKey, null); return (s && s.custom) || []; });
  const [showAdd, setShowAdd] = useState(false);
  useEffect(() => { const s = LS.get(mealsKey, null) || {}; LS.set(mealsKey, { ...s, slots, custom }); }, [slots, custom]);
  /* meal_logged fires once per slot per day, no matter how often a slot is re-logged after swaps. */
  const trackMealOnce = (slot) => {
    const s = LS.get(mealsKey, null) || {};
    const tracked = s.tracked || {};
    if (tracked[slot]) return;
    tracked[slot] = true;
    LS.set(mealsKey, { ...s, tracked });
    track("meal_logged", { slot });
  };
  // Functional updates: swap fires onIdx() then onLogged() back to back, so both must read the
  // latest slots or the second call clobbers the first (that was the "swap does nothing" bug).
  const setIdx = (si, i) => setSlots(prev => prev.map((s, j) => j === si ? { ...s, idx:i } : s));
  const setLogged = (si, v) => { setSlots(prev => prev.map((s, j) => j === si ? { ...s, logged:v } : s)); if (v) trackMealOnce(slotKeys[si]); };
  const consumed = slots.reduce((acc, s, si) => {
    if (!s.logged) return acc;
    const m = MEAL_DB[slotKeys[si]][s.idx];
    return { kcal:acc.kcal+m.kcal, p:acc.p+m.p, c:acc.c+m.c, f:acc.f+m.f };
  }, custom.reduce((a, m) => ({ kcal:a.kcal+m.kcal, p:a.p+m.p, c:a.c+m.c, f:a.f+m.f }), { kcal:0, p:0, c:0, f:0 }));
  const kcalTarget = getKcalTarget();
  const left = Math.max(0, kcalTarget - consumed.kcal);
  const anyLogged = consumed.kcal > 0;
  return (
    <>
      <div className="screen-head">
        <span className="eyebrow"><span className="d"></span> Nutrition · Today</span>
        <h1>{consumed.kcal.toLocaleString()} / {kcalTarget.toLocaleString()} kcal</h1>
        <p>{anyLogged ? left.toLocaleString() + " kcal left · high-protein day" : "Nothing logged yet · log meals to fill your rings"}</p>
      </div>
      <div className="card">
        <div className="macros">
          <div className="ring-wrap"><Ring value={consumed.p} target={NUTRI_TARGET.p} unit="g" color="var(--accent)" /><div className="cap">Protein</div></div>
          <div className="ring-wrap"><Ring value={consumed.c} target={NUTRI_TARGET.c} unit="g" color="var(--accent-2)" /><div className="cap">Carbs</div></div>
          <div className="ring-wrap"><Ring value={consumed.f} target={NUTRI_TARGET.f} unit="g" color="var(--pos)" /><div className="cap">Fat</div></div>
        </div>
      </div>
      <div className="card">
        <div className="card-h"><div><h3>Today's meal plan</h3><div className="sub">One meal per slot. Edit it, swap the recipe, or log your own.</div></div></div>
        {slotKeys.map((s, si) => <MealSlot key={s} slot={s} idx={slots[si].idx} logged={slots[si].logged} onIdx={(i)=>setIdx(si, i)} onLogged={(v)=>setLogged(si, v)} />)}
      </div>
      {custom.length > 0 && (
        <div className="card">
          <div className="card-h"><h3>Logged yourself</h3><span className="tag pos">{custom.length}</span></div>
          {custom.map((m, i) => (
            <div className="ex" key={i}><div className="body"><div className="nm" style={{fontSize:14}}>{m.nm}</div><div className="sub">{m.kcal} kcal · {m.p}P/{m.c}C/{m.f}F</div></div></div>
          ))}
        </div>
      )}
      {showAdd
        ? <CustomFood onLog={(m)=>{ setCustom([...custom, m]); setShowAdd(false); trackMealOnce("custom"); }} onCancel={()=>setShowAdd(false)} />
        : <button className="btn ghost" style={{marginBottom:14}} onClick={()=>setShowAdd(true)}>+ Log a food yourself</button>}
      <NutritionCheckin />
    </>
  );
}

/* ---- log-a-food-yourself fallback ---- */
function CustomFood({ onLog, onCancel }) {
  const [nm, setNm] = useState("");
  const [kcal, setKcal] = useState("");
  const [p, setP] = useState("");
  const [c, setC] = useState("");
  const [f, setF] = useState("");
  const ready = nm.trim() && kcal;
  return (
    <div className="card">
      <div className="card-h"><div><h3>Log a food</h3><div className="sub">Name and rough macros — close enough counts.</div></div></div>
      <div className="field"><label>What did you eat?</label><input className="input" placeholder="e.g. Chicken burrito" value={nm} onChange={e=>setNm(e.target.value)} /></div>
      <div className="field"><label>Calories</label><input className="input" type="number" inputMode="numeric" placeholder="kcal" value={kcal} onChange={e=>setKcal(e.target.value)} /></div>
      <div className="grid2">
        <div className="field"><label>Protein (g)</label><input className="input" type="number" inputMode="numeric" placeholder="P" value={p} onChange={e=>setP(e.target.value)} /></div>
        <div className="field"><label>Carbs (g)</label><input className="input" type="number" inputMode="numeric" placeholder="C" value={c} onChange={e=>setC(e.target.value)} /></div>
      </div>
      <div className="field"><label>Fat (g)</label><input className="input" type="number" inputMode="numeric" placeholder="F" value={f} onChange={e=>setF(e.target.value)} /></div>
      <div style={{display:"flex",gap:9}}>
        <button className="btn ghost sm" style={{flex:1}} onClick={onCancel}>Cancel</button>
        <button className="btn sm" style={{flex:1}} disabled={!ready} onClick={()=>onLog({ nm:nm.trim(), kcal:Number(kcal)||0, p:Number(p)||0, c:Number(c)||0, f:Number(f)||0 })}>Log it</button>
      </div>
    </div>
  );
}

/* ---- small shared UI pieces the screen uses ---- */
function Ring({ value, target, unit, color }) {
  const pct = Math.min(1, value / target);
  const R = 30, C = 2 * Math.PI * R;
  return (
    <div className="ring">
      <svg width="74" height="74" viewBox="0 0 74 74">
        <circle cx="37" cy="37" r={R} fill="none" stroke="var(--raised)" strokeWidth="7"/>
        <circle cx="37" cy="37" r={R} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 37 37)"/>
      </svg>
      <div className="lbl"><span className="v">{value}</span><span className="u">{unit}</span></div>
    </div>
  );
}
function Scale({ value, onChange, lo, hi }) {
  return (
    <>
      <div className="scale">
        {[1,2,3,4,5].map(n => <button key={n} className={value===n?"on":""} onClick={()=>onChange(n)}>{n}</button>)}
      </div>
      <div className="scale-ends"><span>{lo}</span><span>{hi}</span></div>
    </>
  );
}
