import {accountClient} from './account-client.js';

const labels = {
  creating:'受付を確認中', open:'支払い待ち', pending:'支払い確認中',
  paid:'テスト決済済み', expired:'受付終了', review:'支払いの確認が必要です'
};
const prefix = '/api/v1/account/billing';
const date = new Intl.DateTimeFormat('ja-JP', {
  timeZone:'Asia/Tokyo', year:'numeric', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit'
});
function price(item) {
  if (item.currency === 'usd') return '$' + (item.amount / 100).toFixed(2);
  return item.amount.toLocaleString('ja-JP') + '円';
}
function target(url) {
  const parsed = new URL(url);
  if (parsed.origin !== 'https://checkout.stripe.com' || parsed.username || parsed.password)
    throw Error('決済画面の接続先を確認できませんでした。');
  return parsed.href;
}

export async function mountBillingAccount({
  session, document=globalThis.document, client=accountClient,
  navigate=url=>location.assign(url), location=globalThis.location,
  history=globalThis.history, storage
}={}) {
  if (!session.enabled || !session.user) return;
  const root = document.getElementById('billing-test-panel');
  if (!root) return;
  function el(tag, text='') {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  const heading = el('h2','料金プラン');
  const notice = el('p','テスト決済です。実際の請求はありません。確認用の残高は本番の画像生成には使えません。');
  const wallet = el('p');
  const term = el('p');
  const storageInfo = el('p');
  const choices = el('fieldset');
  const terms = el('p','米ドル建ての一括払いです。自動更新・翌月への繰り越しはありません。');
  const consent = el('input');
  const consentLabel = el('label');
  const consentText = el('span');
  const buy = el('button','テスト決済を始める');
  const status = el('p');
  const refresh = el('button','購入履歴を更新');
  const list = el('div');
  notice.className = 'test-payment-notice';
  wallet.className = 'test-payment-wallet';
  term.className = terms.className = storageInfo.className = 'plan-terms';
  choices.className = 'plan-choices';
  consent.type = 'checkbox';
  consentLabel.className = 'test-payment-consent';
  consentLabel.append(consent,consentText);
  buy.type = refresh.type = 'button';
  buy.disabled = true;
  refresh.className = 'secondary';
  status.setAttribute('role','status');
  root.replaceChildren(heading,notice,wallet,term,storageInfo,choices,terms,consentLabel,buy,status,refresh,list);
  root.hidden = false;

  let config, orders = [], selected, busy = false;
  const attempts = new Map();
  const userKey = 'samune-test-checkout:' + session.user.id;
  try { storage ??= globalThis.sessionStorage; } catch {}
  function checkoutKey(packId, retryKey) {
    const key = userKey + ':' + packId;
    let value = retryKey || attempts.get(key);
    try { value ||= storage?.getItem(key); } catch {}
    if (!/^[-a-zA-Z0-9_]{16,120}$/.test(value ?? '')) value = crypto.randomUUID();
    attempts.set(key,value);
    try { storage?.setItem(key,value); } catch {}
    return value;
  }
  function forget(packId) {
    attempts.delete(userKey + ':' + packId);
    try { storage?.removeItem(userKey + ':' + packId); } catch {}
  }
  const pending = () => orders.find(order => ['creating','open','pending'].includes(order.status));
  const planById = id => id === config.storageAddOn.id ? config.storageAddOn : config.packs.find(pack => pack.id === id);
  function available(pack) {
    if (pack.id === config.storageAddOn.id) return !config.storage.endsAt;
    return !config.activePlan && (pack.months !== 0 || config.trialEligible);
  }
  function setActions() {
    const current = pending();
    const enabled = config?.configured && !busy && consent.checked;
    const eligible = current ? current.retryKey || current.checkoutUrl : selected && available(planById(selected));
    buy.disabled = !enabled || !eligible;
    buy.textContent = current ? 'テスト決済を続ける' : 'テスト決済を始める';
    refresh.disabled = busy;
    consent.disabled = busy || !config?.configured || !eligible;
    choices.disabled = busy || !!current;
    consentLabel.hidden = buy.hidden = !current && !eligible;
    if (config && eligible) {
      const offer = planById(current?.packId ?? selected);
      const name = offer?.label ?? current.credits + '枚分';
      consentText.textContent = name + '（' + price(current ?? offer) + '）のテスト決済を行います。';
      if (!current) terms.textContent = offer.id === config.storageAddOn.id
        ? '保存枠のみを1か月分、米ドルで前払いします。自動更新はありません。'
        : '米ドル建ての一括払いです。自動更新・翌月への繰り越しはありません。お試し15枚に有効期限はありません。';
    }
  }
  function renderPlans() {
    const current = pending();
    const previous = selected;
    const offers = [...config.packs,config.storageAddOn];
    selected = current?.packId ??
      offers.find(pack => pack.id === selected && available(pack))?.id ??
      config.activePlan?.packId ??
      config.packs.find(available)?.id;
    if (previous !== selected) consent.checked = false;
    choices.replaceChildren(el('legend','生成プラン'));
    for (const pack of offers) {
      const isStorage = pack.id === config.storageAddOn.id;
      if (isStorage) {
        const heading = el('p','保存オプション');
        heading.className = 'storage-heading';
        choices.append(heading);
      }
      const label = el('label');
      const radio = el('input');
      radio.type = 'radio';
      radio.name = 'plan';
      radio.value = pack.id;
      radio.disabled = !available(pack);
      radio.checked = selected === pack.id;
      radio.addEventListener('change',() => {
        if (!radio.checked || radio.disabled || choices.disabled) return;
        selected = pack.id;
        consent.checked = false;
        setActions();
      });
      const copy = el('span');
      let allowance = pack.months ? '月' + pack.credits + '枚まで' : '合計' + pack.credits + '枚・初回限定';
      if (isStorage) {
        label.className = 'storage-choice';
        allowance = config.storage.endsAt ? '利用中' : '1か月分・生成枚数は増えません';
      } else if (config.activePlan?.packId === pack.id) allowance += '・利用中';
      else if (!pack.months && !config.trialEligible) allowance = '生成プランの初回購入限定';
      copy.append(el('strong',pack.label),el('small',allowance));
      label.append(radio,copy,el('b',price(pack)));
      choices.append(label);
    }
    const active = config.activePlan;
    storageInfo.textContent = '制作履歴は直近' + config.storage.limit + '枚まで。' +
      (config.storage.endsAt ? date.format(new Date(config.storage.endsAt)) + '（日本時間）に7枚へ戻ります。' : '') +
      '枠を超えた画像は30日間ダウンロードでき、その後削除されます。';
    term.hidden = !active;
    if (active) {
      const next = active.nextResetAt ? '次の枠の更新 ' + date.format(new Date(active.nextResetAt)) + ' ／ ' : '';
      term.textContent = planById(active.packId).label + 'プランの' + active.month + 'か月目。' +
        next + '終了 ' + date.format(new Date(active.endsAt)) + '（日本時間）';
    }
    if (current) {
      const name = planById(current.packId)?.label ?? current.credits + '枚分';
      terms.textContent = '受付中の注文　' + name + '・' + price(current) + '（テスト）';
    } else {
      terms.textContent = 'プランは自動更新されません。';
    }
  }
  function renderOrders() {
    list.replaceChildren();
    for (const order of orders) {
      const card = el('article');
      const name = planById(order.packId)?.label ?? order.credits + '枚分';
      card.append(el('h3',name + '・' + price(order) + '（テスト）'),el('p',labels[order.status] ?? '確認中'));
      if (order.createdAt) card.append(el('small',date.format(new Date(order.createdAt)) + ' 受付（日本時間）'));
      if (['open','pending'].includes(order.status)) {
        for (const [action,label] of [['confirm','支払い状況を確認'],['cancel','未払いの注文を取り消す']]) {
          const button = el('button',label);
          button.type = 'button';
          button.className = 'secondary';
          button.disabled = busy;
          button.addEventListener('click',() => run(() => reconcile(order.id,action)));
          card.append(button);
        }
      }
      list.append(card);
    }
  }
  async function load() {
    const [next, data] = await Promise.all([client.json(prefix + '/status'),client.json(prefix + '/orders')]);
    config = next;
    orders = data.orders;
    wallet.textContent = '確認用の残高：' + data.testCredits.available + '枚';
    if (!config.configured) status.textContent = 'テスト決済の接続は準備中です。';
    renderPlans();
    setActions();
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    status.textContent = '';
    setActions();
    renderOrders();
    try { await task(); }
    catch (error) { status.textContent = error.message; }
    finally {
      busy = false;
      setActions();
      renderOrders();
    }
  }
  async function reconcile(id, action) {
    const {order} = await client.json(prefix + '/orders/' + encodeURIComponent(id) + '/' + action,{method:'POST'});
    if (['paid','expired','review'].includes(order.status)) {
      forget(order.packId);
      consent.checked = false;
    }
    await load();
    if (order.status === 'paid') {
      status.textContent = order.packId === config.storageAddOn.id
        ? '保存オプションのテスト決済を確認しました。現在の保存枚数と期限は上の制作履歴欄で確認できます。生成枠は変わりません。'
        : '支払いを確認しました。確認用の残高に反映済みです。本番の生成枠は変わりません。';
    } else if (order.status === 'expired') {
      status.textContent = '注文の受付が終了しました。プランを選び直せます。';
    } else status.textContent = labels[order.status] ?? '確認中です。';
  }
  async function startCheckout() {
    const current = pending();
    if (current?.checkoutUrl) return navigate(target(current.checkoutUrl));
    const packId = current?.packId ?? selected;
    const key = checkoutKey(packId,current?.retryKey);
    status.textContent = '決済画面を開いています。';
    try {
      const order = await client.json(prefix + '/checkout',{
        method:'POST',
        headers:{'Content-Type':'application/json','Idempotency-Key':key},
        body:JSON.stringify({packId,testConsent:true})
      });
      if (order.checkoutUrl) {
        const url = target(order.checkoutUrl);
        forget(packId);
        return navigate(url);
      }
      forget(packId);
      await load();
      status.textContent = labels[order.status] ?? '購入履歴を確認してください。';
    } catch (error) {
      try { await load(); } catch {}
      throw error;
    }
  }
  consent.addEventListener('change',setActions);
  buy.addEventListener('click',() => { if (!buy.disabled) return run(startCheckout); });
  refresh.addEventListener('click',() => run(load));
  await run(async () => {
    await load();
    const url = new URL(location.href);
    const outcome = url.searchParams.get('checkout');
    const orderId = url.searchParams.get('order');
    if (outcome) {
      history.replaceState(null,'','/account#billing-test-panel');
      if (outcome === 'returned' && /^[a-f0-9-]{36}$/.test(orderId ?? '')) await reconcile(orderId,'confirm');
      else if (outcome === 'cancelled') status.textContent = '決済画面から戻りました。支払い完了を確認するまで残高は増えません。';
    }
    if (outcome || url.hash === '#billing-test-panel') root.scrollIntoView?.();
  });
}
