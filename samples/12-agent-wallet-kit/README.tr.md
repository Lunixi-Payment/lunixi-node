# Agent cüzdan kiti

[English](README.md)

Kendi cüzdanını işleten ve kullanıcılarının yapay zekâ agent'larının bu cüzdana
giriş yapıp işlem yapmasını isteyen şirketler için. Cüzdan, içindeki para ve
kullanıcılar sizindir; Lunixi agent'ı doğrular, kullanıcının neye izin
verdiğini (yetki belgesi) kaydeder, tutarları bu belgeden ayırıp kesinleştirir
ve kanıtı saklar. Örnek Lunixi SDK'sını yalnız bunun için kullanır; cüzdanı
kendi bellek içi defteridir (`wallet-store.js`), Lunixi'nin cüzdan ürünü
değildir.

İçindeki her kullanıcı kimliği, hesap, cüzdan numarası, IBAN, alan adı ve tutar
uydurmadır.

## Dosyalar

| Dosya | Ne yapar |
|---|---|
| `wallet-mandate.js` | Yetki belgesi isteği: `auth.login`, `auth.token_refresh`, `account.balance_read`, `wallet.transfer`, `wallet.withdraw_iban`, `wallet.top_up` işlemleri, sınırlar, günlük hız sınırı, `confirmationAbove`, `integrity.requireBodyBound: true`, `audience` |
| `consent.js` | `POST /me/agents/passkeys` (kullanıcının passkey'ini kaydeder), `POST /me/agents/consents` (belge için meydan okuma), `POST /me/agents/consents/:consentId` (tarayıcının onayı gelir, belge oluşturulur) |
| `agent-login.js` | `POST /agent/login` (`identity.agents.openSession`), `POST /agent/refresh`, `POST /agent/logout` (`endSession`) |
| `agent-mcp.js`, `wallet-tools.js` | `POST /mcp`: `guardAgentTool` arkasında `wallet_balance`, `wallet_transfer`, `wallet_iban_payout`, `wallet_top_up` araçları |
| `passkey-prompts.js` | Araçların passkey kancası: onay metninin kullanıcıyı beklediği ve onayın geri geldiği yer |
| `my-agents.js` | Kullanıcının agent'ları, açık oturumları, tek oturumu kapatma, tek belgeyi iptal, hepsini kaldırma; bekleyen onaylar |
| `browser-screens.js` | `POST /me/screens/check`: cüzdanın kendi web ekranları Web SDK'nın etkileşim izini (`Lunixi.identity.agentSignals.snapshot()`) gönderir, sunucu bunu `identity.analyzeSync` çağrısının `telemetry.agentSignals` alanında iletir; yanıttaki `agent` bloğu sayfayı bir agent'ın doldurup doldurmadığını söyler |
| `operator.js` | Acil durdurmayı açma / kapama, kesinleşmiş ayırmanın makbuzu, kullanıcının agent işlemleri |
| `agent-records.js` | Cüzdanın tuttukları: belge → kullanıcı (agent girişi için), oturum belirtecinin özeti → oturum, işlem → ayırma |
| `app.js`, `server.js`, `http-helpers.js`, `agent-proof.js` | Bağlantılar; `server.js` iki uydurma kullanıcıyla çalıştırır |

## Çalıştırma

```bash
npm install express          # SDK'nın yanına; SDK'nın kendisi Express'e bağlı değildir
cp samples/.env.example samples/.env   # LUNIXI_KEY_ID ve özel anahtarınız, WALLET_PUBLIC_HOST, WALLET_RP_ID
node samples/12-agent-wallet-kit/server.js
```

API anahtarı diğer örneklerdeki gibi okunur (`LUNIXI_KEY_ID`,
`LUNIXI_PRIVATE_KEY_PATH` ya da `LUNIXI_PRIVATE_KEY`). Uçları deneyebilmeniz
için `server.js` kullanıcıyı ve operatörü `x-sample-user` / `x-sample-operator`
başlıklarından "giriş yapmış" sayar; `NODE_ENV=production` ile başlamaz. Her
şeyden önce bunu cüzdanınızın kendi girişiyle değiştirin.

## Çağrı sırası

1. **Passkey** (kullanıcının her cihazı için bir kez). Sayfanız
   `navigator.credentials.create` çalıştırır ve `{ credentialId, spki, coseAlgorithm }`
   değerlerini (`rawId` ve `response.getPublicKey()` için base64url,
   `response.getPublicKeyAlgorithm()`) `POST /me/agents/passkeys` adresine
   gönderir; sunucu bunları `passkeyPublicKeyFromSpki` ile JWK'ye çevirip
   `identity.agentConfirmationKeys.register` çağırır.
2. **İzin.** Kullanıcı izin ekranınızda agent'ı (yayıncı kimliği) seçer.
   `POST /me/agents/consents { issuerId, validDays }` belge isteğini kurar ve
   tam bu gövde için `identity.agentMandates.createConfirmationChallenge`
   ister. Kullanıcıya isteğin neye izin verdiğini gösterin (`allows`, `limits`,
   `confirmationAbove`, `validUntil`), `challenge` ile `navigator.credentials.get`
   çalıştırın, onayı `POST /me/agents/consents/:consentId` adresine gönderin →
   `confirmation` ile `identity.agentMandates.create`. Dönen `mandateId`
   değerini agent'a verin (örneğin yayıncıya geri yönlendirmenizde).
3. **Agent girişi.** Agent `POST /agent/login { mandateId, loginId }` isteğini
   imzalar. Cüzdan imzayı okur (`streamableHttpProofExtractor`), kullanıcıyı
   kendi izin kaydından alır ve `identity.agents.openSession` çağırır. Agent
   yalnız `session.opened` true ise içeri alınır; belirteç bir kez ve yalnız
   yanıt gövdesinde döner, cüzdan oturum kimliğiyle birlikte yalnız SHA-256
   özetini tutar. Aynı `loginId` ile yineleme belirteci yeniden döndürmez
   (409): yeni bir `loginId` ile giriş yapılır.
4. **Araçlar.** Agent `POST /mcp` (`tools/call`) çağrısını imzalar ve oturum
   belirtecini `Agent-Session` başlığında gönderir. Koruma (`policy: 'strict'`,
   `session: { token, required: true }`, `requireBodyBound: 'auto'`,
   `include: ['trust', 'agentHistory']`) agent'ı ve oturumunu doğrular, tutarı
   belgeden ayırır, gerekirse kullanıcıya sorar, cüzdan işlevinizi
   `guard.idempotencyKey` idempotency anahtarıyla çalıştırır ve ayırmayı
   kesinleştirir; işleviniz hata verirse geri bırakır. İşleviniz bu çağrının
   kesinleşecek ayırmasının kimliğini (`guard.reservationId`) sonraki bir
   itiraz için cüzdan işlemiyle birlikte saklar.
5. **Onay.** `confirmationAbove` üstünde (ve her IBAN'a gönderimde) koruma
   ayırmanın meydan okumasını alır (`confirmationChallenge`, maskeli alıcıyla)
   ve `onConfirmationRequired` çağırır. Örnek `statement` metnini kullanıcı
   için bekletir (`GET /me/confirmations`); uygulamanız metni aynen gösterir,
   passkey penceresini açar ve onayı `POST /me/confirmations/:promptId`
   adresine gönderir. 120 saniye içinde yanıt gelmezse çağrı reddedilir
   (`confirmation_required`) ve ayırma geri bırakılır.
6. **Yenileme ve çıkış.** `POST /agent/refresh`, `introspectSession` ile (agent'ın
   imzasıyla) oturumun etkin olduğunu ve bu agent tarafından açıldığını denetler,
   sonra `refreshSession` çağırır. `POST /agent/logout`, `endSession` çağırır.
7. **Agent'larım.** `GET /me/agents`, kullanıcının belgelerini
   (`agentMandates.search({ subjectRef })`: kullanıcı kimliği URL'de değil
   istek gövdesinde gider; `hasMore` sürdükçe sayfa sayfa) ve etkin oturumlarını
   (`agentMandates.listSessions`) listeler. Kullanıcı bir oturumu kapatabilir
   (`endSession`, `ended_by_merchant`), bir belgeyi iptal edebilir (`revoke`:
   ayırmaları bırakılır, oturumları biter) ya da bütün agent izinlerini
   kaldırabilir (`agentMandates.revokeAll({ subjectRef })`, `hasMore` sürdükçe
   yinelenir).
8. **Operasyon.** `PUT /ops/agents/emergency-stop` hesabınızdaki bütün agent
   para hareketlerini bir anda durdurur (`setEmergencyStop`; açarken neden
   zorunludur). Bir itirazda `GET /ops/agents/users/:userId/operations` agent
   işleminin ayırma kimliğini, `GET /ops/agents/receipts/:reservationId` imzalı
   makbuzunu (`getReservationReceipt`) verir.

## Sizin yapacaklarınız

- Cüzdanınızın kendi kullanıcı ve operatör girişi (`app.js` içinde
  `authenticateUser`, `authenticateOperator`), `/me` uçları için CSRF koruması,
  `/agent` ve `/mcp` için hız sınırları.
- İzin ekranı: hangi agent yayıncılarını sunduğunuz, sınırları nasıl
  gösterdiğiniz ve `mandateId` değerini agent'a nasıl verdiğiniz.
- Tarayıcıdaki passkey adımları: kayıt (`navigator.credentials.create`, kendi
  kayıt meydan okumanızla) ve onay (`navigator.credentials.get`); ayrıca kullanıcının bekleyen
  bir onayı nasıl öğreneceği (bildirim, uygulama içi uyarı).
- `wallet-store.js` yerine kendi defteriniz (aynı kurallarla: hesap
  kullanıcınındır, tutarlar kanonik alt birim metnidir, bir idempotency
  anahtarına bir işlem), `agent-records.js` ve `passkey-prompts.js` yerine
  kalıcı depolama.

## Canlıya çıkış listesi

- [ ] Kabul ettiğiniz agent yayıncıları hesabınızda kayıtlı ve etkin; genel alan adınız agent uç alan adlarınızda.
- [ ] `WALLET_PUBLIC_HOST` agent'ların çağırdığı alan adıdır (belgenin `audience` değeri ve imzanın authority'si); `WALLET_RP_ID` hesabınıza kayıtlı passkey alan adıdır.
- [ ] `server.js` içindeki başlıkla giriş kaldırıldı; `/me` ve `/ops` gerçek girişinizin ve CSRF korumasının arkasında.
- [ ] Oturum belirteçleri hiçbir zaman log'a yazılmıyor, açık saklanmıyor, URL'ye konmuyor ve giriş yanıtından sonra geri gönderilmiyor; yalnız özeti tutuluyor.
- [ ] Ham istek gövdesi korumaya alındığı gibi ulaşıyor (`express.json({ verify })` ya da çatınızın karşılığı) ve önündeki hiçbir ara katman JSON'u yeniden yazmıyor.
- [ ] Defteriniz her para hareketinde `guard.idempotencyKey` değerini idempotency anahtarı olarak kullanıyor.
- [ ] Belge sınırları, `confirmationAbove` ve hız sınırı örneğin değil sizin değerleriniz.
- [ ] Onay penceresi `statement` metnini aynen gösteriyor ve ayırmanın süresi dolmadan zaman aşımına uğruyor.
- [ ] Denetim satırları yalnız olay, araç, sonuç, neden kodları ve geçmiş sayılarını taşıyor; log hattınıza gönderiliyor.
- [ ] Bir operatör acil durdurmayı açabiliyor ve makbuzu nerede bulacağını biliyor.
- [ ] "Bütün agent izinlerini kaldır" kullanıcının ayarlarından erişilebilir.
