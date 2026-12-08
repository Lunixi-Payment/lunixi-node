# Agent koruması (MCP araçları ve API işlemleri)

Bir yapay zekâ agent'ı kendi MCP sunucunuzdaki bir aracı ya da API'nizdeki bir işlemi çağırdığında tarayıcı yoktur. Node SDK'sı bu çağrıyı aracınız çalışmadan önce denetleyen bir koruma sunar:

- Agent'ın HTTP mesaj imzası Lunixi'de doğrulanır.
- Müşterinizin agent'a verdiği yetki belgesi (`client.identity.agentMandates`) bu çağrı için denetlenir ve tutar (ya da adet) **ayrılır**; henüz düşülmez.
- Seçtiğiniz kural (politika) kararı verir: izin, ret ya da kullanıcı onayı.
- Aracınız başarıyla biterse ayrılan tutar kesinleşir; ret verilirse ya da aracınız hata verirse geri bırakılır.

Doğrulama yanıtı **kanıttır**; ödeme başlatmaz, kendi başına izin ya da ret vermez. Kararı sizin seçtiğiniz politika verir.

## Hızlı başlangıç

```js
const { guardAgentTool, extendAgentToolMapping, walletTransferToolMapping } = require('@lunixi/node-sdk');

const sendMoney = guardAgentTool(async (args, callContext, guard) => {
  // Yalnız politika izin verdiğinde çalışır.
  return client.wallet.transfers.initiateW2W(args, guard.idempotencyKey);
}, {
  identity: client,
  mapping: extendAgentToolMapping(walletTransferToolMapping, {
    toolName: 'send_money',
    subjectRef: (args, callContext) => callContext.customerId,   // kendi oturumunuzdan
    mandateId: (args, callContext) => callContext.mandateId,
  }),
  policy: 'strict',
  requestId: (callContext, args) => `${callContext.customerId}:${args.transferReference}`,
});
```

MCP sunucunuzda araç işleyicisi olarak `sendMoney(args, { request, customerId, mandateId })` çağırın. `request`, araç çağrısını taşıyan gelen HTTP isteğidir; imza başlıkları buradan okunur.

## Çağrı akışı

1. Araç argümanları eşleme (`mapping`) ile okunur: tutar, para birimi, alıcı, hesap ve diğer referanslar.
2. `identity.agents.verify` çağrılır: `reserve: true`, işlem kodu (`action`), argümanların özeti (`argumentsDigest`) ve bu çağrıya özgü sabit bir idempotency anahtarı ile.
3. Politika kararı verir.
4. **Ret:** ayrılan tutar geri bırakılır, araç çalışmaz.
5. **Onay gerekli:** `onConfirmationRequired` kancanız çağrılır (aşağıya bakın). Kancanın döndürdüğü passkey onayı **aracınız çalışmadan önce** `identity.agents.confirmReservation` ile sunucuya gönderilir; ayrılan tutar açık kalır. Aracınız yalnız yanıt `confirmed` ise çalışır ve ardından 6. adım uygulanır. Onay alınamazsa ya da kabul edilmezse tutar geri bırakılır ve çağrı reddedilir.
6. **İzin:** aracınız çalışır. Başarılı biterse ayrılan tutar aynı tutar ve aynı argüman özetiyle kesinleşir (`commitReservation`). Aracınız hata verirse tutar geri bırakılır ve hata size aynen iletilir.

Tutar taşımayan işlemler (örneğin hesap hareketlerini okuma) aynı akıştan geçer; tutar yerine adet ayrılır.

## Araç eşlemesi (`mapping`)

Eşleme, aracınızın ne yaptığını ve argümanlarda neyin nerede olduğunu söyler:

| Alan | Anlamı |
|---|---|
| `toolName` | Aracınızın adı. Yetki belgesinde araç listesi (`tools`) varsa bu adla karşılaştırılır. |
| `action` | İşlem kodu: işlem sözlüğünden `<aile>.<tür>` (`transfer.fast`, `account.transactions_read` …, bkz. `IDENTITY_AGENT_ACTIONS`) ya da kendi türünüz `custom:<ad>`. |
| `kind` | İşlemin niteliği; **siz belirtirsiniz**: `money_movement` (para hareketi), `commitment` (yükümlülük), `setting_change` (ayar değişikliği), `data_read` (veri okuma). |
| `amount`, `amountFormat` | Tutar. `minor` (varsayılan): küçük birimde tam sayı metni (`"12550"`). `decimal`: ondalık metin (`"125.50"`); para biriminin basamak sayısıyla tam olarak çevrilir. |
| `currency` | Para birimi (`TRY`, büyük harf). |
| `recipientRef`, `accountRef`, `instrumentRef`, `institutionRef` | Alıcı, hesap, araç (kart, fon …) ve kurum referanslarınız. |
| `lookbackDays` | Okuma işlemlerinde kaç gün geriye gidildiği. |
| `subjectRef` | Müşteri kimliğiniz. Agent'ın gönderdiği değerden değil, kendi oturumunuzdan okumanızı öneririz. |
| `mandateId` | Yetki belgesinin kimliği. |
| `productContext` | Sabit bir değer (`direct_api` …). |

Her okuyucu ya bir **yol**dur (`'amount'`, `'payment.amount'`, `'lines.0.amount'`) ya da bir **fonksiyon**dur: `(args, callContext) => değer`.

Tutar kuralları:

- JSON sayısı tutar olarak kabul edilmez; tutar her zaman metindir.
- Ondalık tutar kayan nokta kullanılmadan çevrilir: `"125.50"` TRY → `"12550"`, `"1.234"` KWD → `"1234"`, `"1000"` JPY → `"1000"`.
- Para biriminin taşıyamayacağı kesir (`"125.505"` TRY) yuvarlanmaz; çağrı reddedilir.
- Sıfır tutar reddedilir.

Agent'ın gönderdiği bir argüman kullanılamazsa (eksik, yanlış biçim, fazla kesir) çağrı doğrulamaya gitmeden `arguments_invalid` ile reddedilir. Hata yalnız alanın adını taşır (`amount`, `currency` …), değerini taşımaz.

Argümanlarda kesirli JSON sayısı varsa (`1.5`) argüman özeti üretilemez ve çağrı yine `arguments_invalid` ile reddedilir. Ondalık değerleri metin olarak tanımlayın.

### Lunixi işlemleri için hazır eşlemeler

Argüman adları SDK'daki ilgili yöntemin adlarıdır; aracınızın girdi şeması yöntemle aynıysa argümanları olduğu gibi iletebilirsiniz.

| Dışa aktarılan ad | Yöntem | İşlem kodu | Okunan argümanlar |
|---|---|---|---|
| `paymentToolMapping` | `payments.createIntent` | `payment.card` | `amount`, `currency` |
| `walletPaymentToolMapping` | `wallet.payments.request` | `payment.wallet` | `amount`, `currency` |
| `walletTransferToolMapping` | `wallet.transfers.initiateW2W` | `wallet.transfer` | `amount`, `currency`, alıcı `destinationWalletNo` (yoksa `destinationPhone`), hesap `sourceWalletAccountId` |
| `walletIbanPayoutToolMapping` | `wallet.transfers.initiateW2Iban` | `wallet.withdraw_iban` | `amount`, `currency`, alıcı `iban`, hesap `sourceWalletAccountId` |
| `walletTopUpToolMapping` | `wallet.topups.startCard` | `wallet.top_up` | `amount`, `currency`, hesap `creditWalletAccountId` |
| `refundToolMapping` | `payments.refund` | `custom:payment_refund` | `amount`, `currency` |

Hepsi `money_movement` niteliğindedir. Müşteri (`subjectRef`) ve yetki belgesi (`mandateId`) yöntem argümanı olmadığından `extendAgentToolMapping` ile eklenir. `payments.refund` para birimini ödemeden alır; iade aracınız bu nedenle `currency` argümanı da taşımalıdır. Tutarsız (tamamını iade eden) bir iade bu eşlemeyle reddedilir.

### Bankacılık araçları için şablonlar

Şablonlarda yalnız kendi araç adınızı ve argüman adlarınızı verirsiniz; işlem kodu ve nitelik varsayılanı değiştirilebilir.

| Şablon | Varsayılan işlem kodu | Nitelik | Zorunlu alanlar |
|---|---|---|---|
| `bankTransferToolTemplate` | `transfer.fast` | `money_movement` | `toolName`, `amount`, `currency`, `recipientRef` |
| `cardSettingToolTemplate` | `card.usage_settings_change` | `setting_change` | `toolName`, `instrumentRef` |
| `loanToolTemplate` | `loan.drawdown` | `commitment` | `toolName`, `amount`, `currency` |
| `investmentOrderToolTemplate` | `investment.fund_trade` | `money_movement` | `toolName`, `amount`, `currency`, `instrumentRef` |
| `accountReadToolTemplate` | `account.transactions_read` | `data_read` | `toolName`, `accountRef` |

```js
const eft = bankTransferToolTemplate({
  toolName: 'send_eft',
  action: 'transfer.eft',
  amount: 'transfer.amount', amountFormat: 'decimal',
  currency: 'transfer.currency',
  recipientRef: 'transfer.toIban',
  accountRef: 'fromAccount',
  subjectRef: (args, callContext) => callContext.customerId,
  mandateId: (args, callContext) => callContext.mandateId,
});
```

Kendi eşlemenizi `defineAgentToolMapping({...})` ile tanımlarsınız. `readAgentToolCall(mapping, args, callContext)` bir çağrının nasıl okunduğunu ayrıca görmenizi sağlar.

## Politikalar

Politika seçmek **zorunludur**: `policy` vermezseniz koruma kurulmaz (varsayılan yoktur). Değerler: `'strict'`, `'balanced'`, `'observe'` ya da kendi fonksiyonunuz.

### `strict`

Her nitelikte aynı kural uygulanır:

| Durum | Karar | Neden kodları |
|---|---|---|
| Agent kanıtı yok | ret | `agent_proof_missing` |
| İmza doğrulanamadı | ret | `agent_verification_failed` |
| Agent doğrulanmadı (yalnız beyan vb.) | ret | `agent_not_verified` |
| Yetki belgesi verilmedi | ret | `mandate_missing` |
| Yetki belgesi bulunamadı | ret | `mandate_not_found` |
| Belge bu çağrıyı karşılamıyor (sınır, kapsam, zaman penceresi, süre, iptal …) | ret | `mandate_<durum>` ve belgenin neden kodu (ör. `mandate_exceeded`, `per_transaction_limit`) |
| Tutar ayrılamadı (müşteri referansı yok, imza tekrar korumalı değil …) | ret | `reservation_not_held` ve nedeni |
| Belge bu işlem ya da tutar için kullanıcı onayı istiyor | onay gerekli | `confirmation_required` |
| Diğer | izin | — |

### `balanced`

| Nitelik | Kural |
|---|---|
| `money_movement`, `commitment` | `strict` ile aynı |
| `setting_change` | Doğrulanmış agent ve geçerli yetki belgesi şart; sonuç `strict` ile aynıdır |
| `data_read` | Doğrulanmış agent, yetki belgesi verilmemiş → **izin**. Doğrulanmış agent, yetki belgesi verilmiş → `strict` (belgenin veri kapsamı ve adet sınırı geçerlidir). İmzası doğrulanamayan agent → ret (`agent_verification_failed`). Kanıtı olmayan agent → ret (`agent_proof_missing`). Doğrulanmamış agent → ret (`agent_not_verified`). |

Doğrulama yanıtı, işlem sözlüğündeki bir kodun niteliğini sizin belirttiğinizden daha temkinli bildirirse (`data_read` olarak işaretlenmiş bir `transfer.fast` gibi) `balanced` temkinli olanı kullanır. `custom:` kodlarda sizin belirttiğiniz nitelik geçerlidir.

### `observe`

Her çağrıya izin verir ve `strict` politikasının ne karar vereceğini denetim kaydına (`onAudit`, `observed` alanı) yazar. Zorunlu kılmadan önce ölçüm yapmak için kendi kodunuzda seçtiğiniz bir moddur; bu süre boyunca aracınız her çağrıda çalışır.

### Kendi politikanız

Politika düz bir fonksiyondur: `(ctx) => karar`. `ctx` şunları taşır: `verification` (doğrulama yanıtı), `call` (eşlenmiş çağrı), `reservation` (ayrılan tutar: `held`, `reservationId`, `skippedReason` …), `transport`, `proofPresented` ve `recommendation`.

`recommendation`, panelde bir agent politikası seçtiyseniz sunucunun bu agent çağrısı için önerisidir: `{ decision: 'allow' | 'deny' | 'require_confirmation', reasonCodes, policy, policyVersion }` (`observe` politikasında ayrıca `wouldDecide`). Politika seçmediyseniz `null` olur. Yalnız okunur; bir ödeme ya da fraud kararı değildir. Hazır politikalar (`strict`, `balanced`, `observe`) bu öneriyi kullanmaz, kendi tablolarına göre karar verir; kendi politikanızda isterseniz dikkate alabilirsiniz. Kararı `AgentGuardDecision.allow()`, `.deny(nedenler)` ya da `.requireConfirmation(nedenler)` ile döndürün. Hazır bir politikayı sararak sıkılaştırabilirsiniz:

```js
const { strictAgentPolicy, AgentGuardDecision } = require('@lunixi/node-sdk');

const myPolicy = (ctx) => {
  const base = strictAgentPolicy(ctx);
  if (base.outcome === 'allow' && BigInt(ctx.call.amount ?? '0') > 500000n) {
    return AgentGuardDecision.requireConfirmation('large_amount');
  }
  return base;
};
```

## Kullanıcı onayı

Politika `require_confirmation` döndürdüğünde ve çağrı için tutar ayrıldıysa `onConfirmationRequired(ctx)` kancanız çağrılır. `ctx`, politikanın gördüklerine ek olarak kararı (`ctx.decision`) ve ayrılan tutarın kimliğini (`ctx.reservationId`) taşır. Kancanız:

1. `client.identity.agents.createReservationConfirmationChallenge(ctx.reservationId)` ile tek kullanımlık bir meydan okuma alır (5 dakika geçerli, ayrılan tutarın süresini aşmaz; tutara, para birimine, işleme ve argüman özetine bağlıdır),
2. kendi sayfanızda kullanıcıya passkey onayını yaptırır (`navigator.credentials.get`, `challenge` değeriyle),
3. onayı döndürür: `{ type: 'webauthn', challengeId, credentialId, clientDataJSON, authenticatorData, signature }` (`type` ve `challengeId` dışındakiler base64url).

```js
onConfirmationRequired: async (ctx) => {
  const { challengeId, challenge } = await client.identity.agents.createReservationConfirmationChallenge(ctx.reservationId);
  const assertion = await askUserForPasskey(challenge);      // sizin sayfanız; kullanıcı vazgeçerse null
  if (!assertion) return null;
  return { type: 'webauthn', challengeId, ...assertion };
},
```

**Sıra:** Koruma, kancanın döndürdüğü onayı **aracınız çalışmadan önce** `identity.agents.confirmReservation` ile gönderir. Sunucu onayı doğrular ve ayrılan tutara kaydeder; tutar açık kalır (geri bırakılabilir, süresi değişmez). Aracınız yalnız yanıt `confirmed` ise çalışır (`guard.confirmed: true`). Aracınız başarılı biterse tutar onaysız kesinleştirilir (`commitReservation`; onaylı bir tutar için onay yeniden gönderilmez); aracınız hata verirse tutar geri bırakılır ve yetki belgesine geri döner. Böylece kullanıcının onaylamadığı bir işlem aracınızda hiçbir zaman başlamaz.

| Onay adımının yanıtı | Sonuç |
|---|---|
| `confirmed` (daha önce onaylanmış tutar için `applied: false` ile de gelir) | Aracınız çalışır; sonra tutar kesinleştirilir ya da aracınız hata verirse geri bırakılır. |
| `confirmation_invalid` (neden `confirmationReason`'da, ör. `signature_invalid`) | Çağrı `require_confirmation` ile reddedilir; neden kodları `confirmation_invalid` ve sunucunun nedenidir. Ayrılan tutar geri bırakılır. |
| `reservation_expired`, `reservation_committed`, `reservation_released` | Çağrı `deny` ile reddedilir (`reservation_not_held` ve yanıt). |
| Onay adımına ulaşılamadı (aynı idempotency anahtarıyla en çok `commitAttempts` deneme sonrasında) ya da istek reddedildi | Çağrı `deny` ve `confirmation_unsettled` ile reddedilir; tutar geri bırakılır. |

Kanca `null` döndürürse, kanca tanımlamazsanız ya da çağrı için tutar ayrılmadıysa (yetki belgesi yok: sunucunun onayı doğrulayacağı bir şey yoktur) tutar geri bırakılır ve çağrı `confirmation_required` ile reddedilir. Kanca biçimi bozuk bir onay döndürürse (örneğin `challengeId` UUID değilse) tutar geri bırakılır ve alan adını taşıyan bir `ConfigurationError` atılır. Onay adımı denetim kaydına `confirmed` ya da `confirm_failed` olarak yazılır.

## Hata durumları

| Durum | Davranış |
|---|---|
| Doğrulama çağrısına ulaşılamadı (ağ, zaman aşımı, 5xx, 429, süren istek ya da istek Lunixi'ye ulaşmadan oluşan bir hata, örneğin erişim anahtarı isteğinin ağ hatası) | Çağrı reddedilir (`verify_unavailable`). `failOpenFor: ['data_read']` verirseniz yalnız veri okuma araçları bu durumda kanıtsız çalışır; denetim kaydında `failedOpen: true` görünür. Başka nitelik bu listeye eklenemez. |
| Doğrulama isteği reddedildi (400, 409 çakışma, 401/403) ya da agent'ın imza başlığı kullanılamaz | Çağrı reddedilir (`verify_rejected`). |
| Politika ya da onay kancası hata verdi | Ayrılan tutar geri bırakılır, hata size iletilir. |
| Aracınız hata verdi | Ayrılan tutar geri bırakılır, aracınızın hatası aynen iletilir. |
| Araç başarılı, kesinleştirme başarısız | Aracın etkisi gerçekleşmiştir: araç **yeniden çalıştırılmaz** ve sonucu size döner. Kesinleştirme aynı idempotency anahtarıyla en çok `commitAttempts` (varsayılan 3, en çok 5) kez denenir; yalnız ağ, zaman aşımı, 5xx ve 429 yeniden denenir. Yine olmazsa denetim kaydına `commit_failed` yazılır. Ayrılan tutar süresi dolunca geri bırakılır; kesinleştirmeyi `reservationId` ve çağrı anahtarı + `.commit` ile siz de yeniden deneyebilirsiniz. |
| Geri bırakma başarısız | Asıl sonuç (ret ya da aracın hatası) değişmez; denetim kaydına `release_failed` yazılır. Tutar süresi dolunca kendiliğinden geri bırakılır. |

Ayrılan tutarın ömrü `reserveTtlSeconds` ile (10–900 sn) ayarlanır; verilmezse sunucu varsayılanı (300 sn) geçerlidir. Aracınız bu süreden uzun sürüyorsa süreyi artırın.

## İdempotency

`requestId(callContext, args)` aynı çağrının yeniden denenmesinde aynı değeri döndürmelidir (örneğin müşteri ve sipariş referansı). MCP kararlı bir çağrı kimliği vermez; bu değeri kendi verinizden üretin.

Araç adı, `requestId` ve argüman özetinden sabit anahtarlar üretilir (`agentGuardCallKeys`): `call` (`agk2_` + 64 onaltılık karakter), `verify`, `confirm`, `commit`, `release`. Aynı çağrı yeniden geldiğinde aynı anahtarlar gider; tutar ikinci kez ayrılmaz. Aracınıza `guard.idempotencyKey` olarak verilen `call` anahtarını başlattığınız işlemin (ödeme, transfer) idempotency anahtarı olarak kullanın: yeniden denenen çağrı ikinci bir işlem başlatmaz.

Yeniden denenen bir çağrıda ayrılan tutar artık açık değilse (geri bırakılmış ya da süresi dolmuşsa) tutar ayrılmış sayılmaz ve `strict` çağrıyı reddeder.

## Denetim kaydı (`onAudit`)

`onAudit(event)` her karar ve her onay / kesinleştirme / geri bırakma adımı için çağrılır. Olaylar: `decision`, `confirmed`, `confirm_failed`, `committed`, `commit_failed`, `released`, `release_failed`. Bir olay şunları taşır: araç adı, işlem kodu, nitelik, politika adı, çağrı anahtarı, doğrulama ve rezervasyon kimlikleri, karar, neden kodları, `observed` (`observe` politikasında), deneme sayısı, hata kodu ve süreler (ms).

Olaylar **hiçbir zaman** argüman değerlerini, referansları (müşteri, alıcı, hesap) ya da imza başlıklarını taşımaz. `onAudit` hata verirse çağrının sonucu değişmez. Koruma log'a hiçbir şey yazmaz.

## Çekirdek: `createAgentGate`

Sarmalayıcı kullanmadan aynı adımları kendiniz yönetmek için:

```js
const gate = createAgentGate({ identity: client, mapping, policy: 'strict', requestId });
const handle = await gate.begin(args, callContext);
if (handle.outcome !== 'allow') return refuse(handle.reasonCodes);   // ayrılan tutar geri bırakıldı
try {
  const result = await runTool(args, handle.keys.call);
  await handle.commit();                    // API hatasında hata fırlatmaz, sonucu döndürür
  return result;
} catch (error) {
  await handle.release('tool_failed');
  throw error;
}
```

`commit()` ve `release()` bir kez çalışır; ikinci çağrı ilk sonucu döndürür.

## İstek gövdesi

Agent'ın imzası istek gövdesini de kapsayabilir (`content-digest`). `streamableHttpProofExtractor({ rawBody: (callContext) => hamGövde })` verirseniz, `Content-Digest` başlığı taşıyan bir istekte koruma bu başlığı ve aldığınız gövdenin özetini (`contentDigest(hamGövde)`) doğrulamaya gönderir. Ham gövde, ayrıştırılmadan önce elinizde olduğu biçimiyle (metin ya da `Buffer`) ve eşzamanlı olarak verilmelidir; gövdenin kendisi Lunixi'ye gönderilmez. Doğrulama yanıtındaki `bodyBound: true`, aldığınız gövdenin agent'ın imzaladığı gövde olduğunu gösterir.

## stdio

stdio taşımasında HTTP başlığı yoktur. `extractProof: stdioProofExtractor()` kanıt göndermez; agent doğrulanamaz ve tutar ayrılmaz. `strict` ve `balanced` bu çağrıları reddeder. İstemcinin iletide kendisi hakkında söyledikleri kanıt sayılmaz.

## Sürüm 1 (`withAgentGuard`)

`withAgentGuard` değişmeden çalışmaya devam eder ancak kullanımdan kaldırılacaktır. Sürüm 1'de tutar doğrulama sırasında, kuralınız çalışmadan önce düşülebilir (`consume: true`); sonradan verilen ret ya da aracın hatası tutarı geri vermez. Yeni entegrasyonlarda `guardAgentTool` kullanın.

Örnekler: `samples/11-agent-guard`.
