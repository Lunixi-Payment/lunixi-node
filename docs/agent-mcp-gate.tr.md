# Agent kapısı (`lunixi-agent-gate`): yazmadığınız bir MCP sunucusunun önünde

[Agent koruması](agent-guard.tr.md) (`guardAgentTool`) kendi yazdığınız araç işleyicilerini korur. Bazen MCP sunucusu sizin değildir: örneğin bir ödeme sağlayıcısının MCP sunucusunu kullanırsınız ve kodunu değiştiremezsiniz. Agent kapısı bu sunucunun **önünde** çalışan küçük bir aracı sunucudur (proxy). Bir yapay zekâ agent'ının yaptığı her araç çağrısı, o sunucuya ulaşmadan önce:

- agent'ın HTTP mesaj imzasıyla Lunixi'de doğrulanır,
- müşterinizin agent'a verdiği yetki belgesine (mandate) göre denetlenir ve tutarı **ayrılır**,
- seçtiğiniz politikaya göre izin alır ya da reddedilir.

Kapı, Node SDK'sındaki agent koruması çekirdeğini (`createAgentGate`) kullanır; doğrulama, politikalar, ayırma (hold) ve idempotency aynı kurallarla işler.

## Şema

```
                    (HTTPS)                         (HTTP, yerel)                (HTTP ya da stdio)
  Agent  ─────────────────▶  TLS uç noktanız  ─────────────────▶  lunixi-agent-gate  ─────────────────▶  Asıl MCP sunucusu
                                                                       │
                                                                       │ her tools/call için
                                                                       ▼
                                                    Lunixi: agents.verify (ayır) → commit / release
```

- Agent'lar kapıya MCP'nin Streamable HTTP taşımasıyla bağlanır.
- Kapı asıl sunucuya Streamable HTTP ile (adres ve sunucunun API anahtarı gibi başlıklar) ya da stdio ile (sunucuyu alt süreç olarak başlatır) bağlanır.
- Kapı TLS sonlandırmaz. Kapıyı kendi TLS uç noktanızın (yük dengeleyici, ters proxy) arkasında çalıştırın; varsayılan olarak yalnız `127.0.0.1` adresini dinler.

## Kapı ne yapar

| Gelen ileti | Davranış |
|---|---|
| `tools/call`, eşlemesi var | Doğrulama + ayırma + politika. Ret: asıl sunucuya hiç gitmez. İzin: çağrı **olduğu gibi** iletilir; sonuca göre ayrılan tutar kesinleşir ya da geri bırakılır (aşağıya bakın). |
| `tools/call`, eşlemesi yok | Reddedilir (`tool_not_mapped`, JSON-RPC `-32602`). Asıl sunucuya gitmez. |
| `tools/list` | Varsayılan olarak yalnız eşlenmiş araçlar gösterilir (`filterToolsList: false` ile kapatılır). |
| Diğer her şey (`initialize`, bildirimler, `ping`, kaynaklar, istemler …) | Değiştirilmeden iletilir. SSE akışları belleğe toplanmadan, geldikçe aktarılır; oturum başlığı (`Mcp-Session-Id`) da aktarılır. |
| JSON-RPC toplu ileti (dizi) | Reddedilir (HTTP 400). Desteklenen MCP sürümlerinde toplu ileti yoktur; bir araç çağrısı toplu iletinin içine saklanamaz. |
| Aynı üye adını iki kez taşıyan ileti | Reddedilir (HTTP 400): kapı ile asıl sunucu aynı baytlardan farklı ileti okuyamaz. |

## Adım adım kurulum

1. **Araçları belirleyin.** Asıl sunucunun güncel belgesinden (ya da `tools/list` yanıtından) araç adlarını ve argüman adlarını alın. Örnek yapılandırmadaki `create_payment`, `create_refund`, `get_balance` adları yalnız **yer tutucudur**.
2. **Yapılandırma dosyasını yazın.** Örnek: `src/agent-mcp-gate/examples/payment-mcp-gate.json`. Her araç için işlem kodunu (`action`), niteliğini (`kind`) ve tutar, para birimi, alıcı gibi değerlerin argümanlarda nerede olduğunu yazın.
3. **Gizli değerleri ortam değişkenine koyun.** Asıl sunucunun API anahtarı dosyaya yazılmaz; dosyada yalnız değişkenin adı geçer: `"authorization": { "fromEnv": "PAYMENT_MCP_AUTHORIZATION" }`. Lunixi kimlik bilgileri SDK'nın olağan değişkenlerinden okunur: `LUNIXI_KEY_ID`, `LUNIXI_PRIVATE_KEY_PATH` (ya da `LUNIXI_PRIVATE_KEY`), isteğe bağlı `LUNIXI_BASE_URL`.
4. **Denetleyin:**
   ```sh
   lunixi-agent-gate --check --config agent-gate.json
   ```
   Etkin araç tablosu, her aracın yetki belgesi olmadan geçip geçmeyeceği ve gereken ortam değişkenlerinin tanımlı olup olmadığı (değerleri değil) yazılır. Kapı başlatılmaz.
5. **Başlatın:**
   ```sh
   lunixi-agent-gate --config agent-gate.json
   ```
6. **Asıl sunucuyu kapatın.** Asıl MCP sunucusuna yalnız kapı ulaşabilmelidir (ağ kuralı, özel ağ, yalnız kapının bildiği kimlik bilgisi). Aksi hâlde agent kapıyı atlayabilir.
7. **Agent'lara kapının adresini verin** (`https://mcp.magazaniz.example/mcp` gibi). Agent'lar bu adresi imzalar.

## Yapılandırma

Dosya JSON'dur. Fonksiyon kullanmak isterseniz (`policy` ya da bir değer kaynağı için) aynı nesneyi dışa aktaran bir `.js` / `.cjs` modülü verebilirsiniz. Açıklama için her nesneye `$comment` alanı ekleyebilirsiniz. Hatalar alanın adını söyler, değeri yazmaz.

| Alan | Anlamı |
|---|---|
| `listen` | `{ "host": "127.0.0.1", "port": 8931, "path": "/mcp" }`. `port` zorunludur. |
| `publicAuthority` | **Zorunlu.** Agent'ların adreslediği ve imzaladığı ana bilgisayar adı (gerekirse port ile), örn. `mcp.magazaniz.example`. Birden fazlaysa liste. Kimlik anahtarınızın izinli kaynakları arasında olmalıdır. |
| `trustedProxy` | `{ "addresses": ["10.0.0.5"], "hostHeader": "x-forwarded-host" }`. Yalnız bu adreslerden gelen isteklerde iletilen ana bilgisayar başlığı dikkate alınır (o da `publicAuthority` listesindeyse). |
| `allowedOrigins` | `Origin` başlığında izin verilen kaynaklar. Başka bir `Origin` HTTP 403 alır. |
| `upstream` | HTTP: `{ "type": "http", "url": "https://…/mcp", "headers": { "authorization": { "fromEnv": "DEGISKEN" } } }`. stdio: `{ "type": "stdio", "command": "…", "args": […], "cwd": "…", "env": { "API_KEY": { "fromEnv": "DEGISKEN" } }, "inheritEnv": ["PATH", …], "stderr": "inherit" }`. Düz `http://` yalnız aynı makinedeki bir sunucu için kabul edilir (`allowPlainHttp: true` ile değiştirilebilir). Adreste kullanıcı adı, parola ya da sorgu kabul edilmez. |
| `policy` | **Zorunlu**, varsayılan yoktur: `strict`, `balanced`, `observe` (ya da `.js` yapılandırmada kendi fonksiyonunuz). |
| `tools` | **Zorunlu.** Araç adı → eşleme: `action`, `kind` (zorunlu), `amount`, `amountFormat` (`minor` ya da `decimal`), `currency`, `recipientRef`, `accountRef`, `instrumentRef`, `institutionRef`, `lookbackDays`, `productContext`. Değerler argümanlardaki noktalı yollardır (`payment.amount`). Listede olmayan araç reddedilir. |
| `customer` | `subjectRef` (müşteri) ve `mandateId` (yetki belgesi) nereden okunur: `{ "header": … }`, `{ "argument": … }`, `{ "meta": … }` (çağrının `_meta` anahtarı) ya da bunların listesi (ilk bulunan kullanılır). Varsayılan: `lunixi-subject-ref` ve `lunixi-mandate-id` başlıkları. Araç bazında da verilebilir. |
| `requestId` | Aynı çağrının yeniden denenmesinde aynı kalan değer: `{ "header": "idempotency-key" }`, `{ "argument": … }` ya da `{ "meta": … }`. Verilmezse aşağıya bakın. |
| `failOpenFor` | `[]` (varsayılan) ya da `["data_read"]`: doğrulamaya ulaşılamadığında yalnız veri okuma araçları çalışır. |
| `reserveTtlSeconds` | Ayrılan tutarın ömrü, 10–900 sn (verilmezse sunucu varsayılanı 300 sn). `timeouts.toolCallMs` + `timeouts.verifyMs` süresini kapsamalıdır. |
| `filterToolsList` | Varsayılan `true`. |
| `session` | Agent oturumu: `{ "header": "lunixi-agent-session", "required": true }`. Belirteç bu başlıktan okunur ve doğrulama çağrısına `sessionToken` olarak eklenir. `required` varsayılanı `false`'tur. Ayrıntı aşağıda. |
| `requireBodyBound` | `true`: agent imzası istek gövdesini kapsamayan (yanıtta `bodyBound: true` olmayan) her araç çağrısı `body_not_bound` ile reddedilir. `"auto"`: aynı kural yalnız `strict` politikasında para hareketi ve taahhüt araçlarına uygulanır. Verilmezse eskisi gibi. Kapı gövde özetini her zaman gönderir; yanıt `bodyBound: true` ise asıl sunucuya giden argümanların imzalanan gövdedeki argümanlarla aynı olduğu da denetlenir (log satırında `argumentsBodyCheck`). |
| `forwardRequestHeaders`, `forwardResponseHeaders` | Ayrıca aktarılacak başlık adları. Varsayılan olarak yalnız MCP başlıkları aktarılır; agent'ın `Authorization` başlığı, çerezleri ve imza başlıkları asıl sunucuya gitmez. |
| `timeouts` | Agent tarafı: `headersMs` (15 sn), `requestMs` (30 sn), `keepAliveMs` (5 sn). Asıl sunucu: `upstreamHeadersMs` (30 sn), `toolCallMs` (120 sn). `verifyMs` (15 sn), `shutdownMs` (10 sn). |
| `limits` | `maxBodyBytes` (1 MiB; aşan istek HTTP 413), `maxHeaderBytes` (16 KiB), `maxResultBytes` (8 MiB; kapının okuması gereken araç sonucu ya da tek bir SSE olayı). |

### Yetki belgesi olmadan geçebilen araçlar

Bir araç yetki belgesi olmadan yalnız şu durumda geçer: eşlemesinde `"kind": "data_read"` yazar **ve** seçtiğiniz politika buna izin verir. `balanced` politikasında doğrulanmış bir agent veri okuma aracını yetki belgesi olmadan çağırabilir; `strict` politikasında her araç yetki belgesi ister. `--check` çıktısındaki son sütun bunu araç bazında gösterir.

## Müşteri ve yetki belgesi bilgisi

Agent, kimin adına ve hangi yetki belgesiyle hareket ettiğini kapıya söylemelidir: varsayılan olarak `lunixi-subject-ref` ve `lunixi-mandate-id` başlıklarıyla (ya da yapılandırdığınız argüman veya `_meta` alanlarıyla).

Bu değerler **doğrulamaya girdi**dir, doğrulanmış bilgi değildir. Açıkça belirtelim: kapı doğrulama için yalnız imza başlıklarını ve isteğin yöntemini, ana bilgisayarını, yolunu ve sorgusunu gönderir. Bu nedenle müşteri ve yetki belgesi başlıkları ve `_meta` alanları **agent'ın imzasının kapsamında değildir** (bunları da kapsayan bir imza doğrulanamadı olarak bildirilir).

Agent'ın isteği `Content-Digest` başlığı taşıyorsa kapı bu başlığı ve aldığı gövdeden kendisinin hesapladığı özeti (`bodyDigest`) de gönderir; gövdenin kendisi gönderilmez. Agent'ın imzası `content-digest` bileşenini kapsıyorsa araç argümanları da imzaya bağlanmış olur (doğrulama yanıtında `bodyBound`). Koruma sunucudaki yetki belgesi denetimindedir: yetki belgesi doğrulanan agent'a ve müşteriye göre denetlenir; başka bir agent'ın ya da başka bir müşterinin belgesi geçerli sayılmaz.

## Agent oturumu

Agent sitenize yetki belgesiyle giriş yaptıysa (sunucunuzda `identity.agents.openSession`), aldığı oturum belirtecini (`ags_…`) her araç çağrısında `session.header` başlığıyla (varsayılan `lunixi-agent-session`) gönderir. Kapı belirteci aracın doğrulama çağrısına ekler; ayrı bir sorgulama yapmaz.

- `required: true` iken başlıksız çağrı doğrulanmadan `session_missing` ile reddedilir.
- Oturum etkin değilse (`ended`, `expired`, `not_found`) ya da biçimi bozuksa çağrı `session_not_active` ile, oturumu çağrıyı imzalayan agent açmadıysa `session_binding_mismatch` ile reddedilir. Bu durumlarda yetki belgesinden tutar ayrılmaz ve çağrı asıl sunucuya gitmez.
- Belirteç bir sırdır: kapının log satırlarına yazılmaz (yalnız `session: { presented, status, binding }`), asıl sunucuya hiçbir zaman aktarılmaz. Başlık adı `forwardRequestHeaders` listesine yazılamaz, MCP ya da taşıma başlığı olamaz.
- Belirteç verildiğinde `failOpenFor` uygulanmaz.

`--check` çıktısındaki `Agent session` satırı kullanılan başlığı ve zorunlu olup olmadığını gösterir.

## Araç çağrısının sonucu

Acil durdurma açıksa (`agent_operations_suspended`), yetki belgesinin (ya da atasının) yayıncısı hesabınızda pasifse (`issuer_inactive`) ya da alt belgenin bir atası artık etkin değilse (`parent_not_active`) araç çağrısı politika çalışmadan bu neden koduyla reddedilir ve asıl sunucuya gitmez; `failOpenFor` bu durumda uygulanmaz.

| Asıl sunucunun yanıtı | Ayrılan tutar | Agent'a giden |
|---|---|---|
| Başarılı sonuç | **Kesinleşir** (`commit`) | Sonuç olduğu gibi |
| `isError: true` olan sonuç, JSON-RPC hatası ya da HTTP 4xx | **Geri bırakılır** (`release`) | Yanıt olduğu gibi |
| Ek girdi isteyen sonuç (`input_required`) | Geri bırakılır; agent yeniden çağırdığında yeni bir ayırma yapılır | Yanıt olduğu gibi |
| Zaman aşımı, kopan bağlantı, HTTP 5xx, okunamayan yanıt (çağrı **iletildikten sonra**) | **Dokunulmaz**: ne kesinleşir ne geri bırakılır; ömrü dolunca kendiliğinden geri bırakılır | JSON-RPC hatası `-32603`, `data.reasonCodes: ["outcome_unknown"]` |

Son satır **bilinmeyen sonuç** durumudur: araç çalışmış olabilir. Kapı çağrıyı yeniden denemez; log satırı ayrı bir olay adı taşır (`tool_call_outcome_unknown`). Agent'a, çağrıyı yeniden yapmadan önce etkisini denetlemesi söylenir.

Reddedilen bir çağrının yanıtı, MCP'nin modelin anlayabileceği hatalar için öngördüğü biçimdedir: `isError: true` olan bir araç sonucu. Yanıt yalnız kararı ve neden kodlarını taşır:

```json
{ "jsonrpc": "2.0", "id": 7, "result": {
  "content": [{ "type": "text", "text": "The agent gate refused this tool call (deny): mandate_exceeded, per_transaction_limit." }],
  "isError": true,
  "_meta": { "com.lunixi/agent-gate": { "outcome": "deny", "reasonCodes": ["mandate_exceeded", "per_transaction_limit"] } } } }
```

Politikanın kullanıcı onayı istediği çağrılar (`require_confirmation`) da reddedilir: kapı kullanıcıya soru soramaz.

Kapının eklediği neden kodları (`AgentMcpGateReasonCode`): `tool_not_mapped`, `request_id_missing`, `request_id_invalid`, `duplicate_call`, `task_augmentation_not_supported`, `outcome_unknown`, `gate_error`. Diğerleri agent korumasının neden kodlarıdır.

## İmzalanan ana bilgisayar

Agent kapıya gönderdiği isteği imzalar; imza ana bilgisayar adını (`@authority`) kapsar. Kapı doğrulamaya şu değeri gönderir:

1. `trustedProxy` tanımlıysa ve istek o adreslerden geldiyse: iletilen ana bilgisayar başlığı (`publicAuthority` listesindeyse),
2. değilse isteğin `Host` başlığı (`publicAuthority` listesindeyse),
3. değilse `publicAuthority` listesinin ilk değeri.

`publicAuthority` olmadan kapı başlamaz. İletilen ana bilgisayar başlıkları güvenilir bir proxy tanımlanmadıkça hiçbir zaman dikkate alınmaz. İstek yolu kapıya değiştirilmeden ulaşmalıdır (imza yolu da kapsar).

## İdempotency ve yeniden denemeler

`requestId` verirseniz aynı değer ve aynı argümanlarla gelen çağrı aynı anahtarları kullanır; tutar ikinci kez ayrılmaz. İlk çağrı zaten iletildiyse ya da hâlâ sürüyorsa, ikinci çağrı asıl sunucuya **gönderilmez** ve `duplicate_call` ile reddedilir: kapı, asıl sunucunun aynı işlemi iki kez yapmayacağını bilemez.

`requestId` vermezseniz:

- İstemcinin MCP oturumu varsa (`Mcp-Session-Id`, 2025-11-25 ve öncesi): oturum kimliği ve JSON-RPC kimliği kullanılır.
- Oturum yoksa (2026-07-28 ve stdio): her çağrı için yeni bir değer üretilir. **Sonuç:** agent aynı çağrıyı yeniden denerse bu yeni bir çağrı sayılır, tutar yeniden ayrılır ve asıl sunucu işlemi iki kez yapabilir. Ödeme gibi araçlarda `requestId` için agent'ın gönderdiği bir idempotency değerini kullanmanızı öneririz.

## MCP sürümü ve taşıma ayrıntıları

Kapı MCP belirtiminin **2026-07-28** sürümüne göre yazılmıştır (oturumsuz Streamable HTTP ve stdio). 2025-06-18 ve 2025-11-25 sürümlerinin oturum başlığı, GET akışı ve DELETE istekleri HTTP üzerinden bağlanan bir asıl sunucuya aktarılır.

Desteklenmeyenler:

- JSON-RPC toplu iletileri (yalnız 2025-03-26 sürümünde vardı): HTTP 400.
- Görev biçimli araç çağrıları (`params.task`, 2025-11-25'te deneysel): reddedilir; kapı sonucu sonradan okunan bir işlemin kesinleşmesini izleyemez.
- Bir 2025-11-25 sunucusunun araç çağrısı akışını yanıt gelmeden kapatıp yanıtı sonradan `Last-Event-ID` ile vermesi: kapı bunu bilinmeyen sonuç olarak işler.

stdio ile bağlanan asıl sunucu:

- Tek süreç bütün agent'lara hizmet eder; kapı her isteğe kendi kimliğini verir ve yanıtı doğru agent'a döndürür.
- `initialize` kullanan eski sürümlerde süreç bir kez başlatılır; sonraki `initialize` istekleri ilk yanıtla karşılanır.
- Sürecin bildirimleri (ilerleme, log) ve kendi istekleri agent'lara aktarılmaz; kendi isteklerine kapı "method not found" ile yanıt verir. `subscriptions/listen` ve GET kullanılamaz; agent'ın `notifications/cancelled` bildirimi iletilmez.
- Süreç yalnız yapılandırmada adını verdiğiniz ortam değişkenlerini alır (`env`, `inheritEnv`); `LUNIXI_` ile başlayan değişkenler hiçbir zaman aktarılmaz.
- **Yeniden başlatma yoktur:** süreç kapanırsa sürmekte olan araç çağrıları bilinmeyen sonuç olur ve kapı 3 çıkış koduyla kapanır. Yeniden başlatmayı süreç yöneticiniz (systemd, konteyner) yapmalıdır.

## İşletim

- **Log:** standart çıktıya her araç çağrısı için bir JSON satırı: araç adı, işlem kodu, nitelik, politika, karar, neden kodları, çağrı anahtarı, doğrulama ve rezervasyon kimlikleri, asıl sunucunun sonuç türü, kesinleştirme / geri bırakma durumu ve süreler. Argüman değerleri, müşteri ve yetki belgesi referansları, oturum kimlikleri, imza başlıkları ve asıl sunucunun kimlik bilgileri **hiçbir zaman** yazılmaz. Ayrıca `gate_started`, `gate_stopped`, `upstream_exited` satırları yazılır.
- **Sınırlar:** istek gövdesi (`maxBodyBytes`), başlık boyutu (`maxHeaderBytes`), başlıkların ve isteğin alınma süresi (`headersMs`, `requestMs`; yavaş istemcilere karşı), asıl sunucunun yanıt süresi (`upstreamHeadersMs`, `toolCallMs`).
- **Kapatma:** SIGTERM ya da SIGINT ile yeni istek alınmaz, süren araç çağrılarının bitmesi `shutdownMs` kadar beklenir, ardından stdio süreci kapatılır (önce girdi kapatılır, sonra SIGTERM, en son SIGKILL).
- **Çıkış kodları:**

| Kod | Anlamı |
|---|---|
| 0 | Düzgün kapandı ya da `--check` ile yapılandırma geçerli |
| 1 | Beklenmeyen iç hata |
| 2 | Kullanım ya da yapılandırma hatası (eksik ortam değişkeni dahil) |
| 3 | Asıl sunucu süreci kapandı ya da başlatılamadı |
| 4 | Yapılandırılan adreste dinlenemiyor |

## Kendi Node sunucunuzda kullanmak

```js
const { createAgentMcpGate, loadAgentMcpGateConfig } = require('@lunixi/node-sdk');

const gate = createAgentMcpGate(loadAgentMcpGateConfig('agent-gate.json'), { identity: client });
await gate.listen();             // ya da var olan sunucunuzda: gate.handleRequest(req, res)
// …
await gate.close();
```

`handleRequest`'i agent'ların imzaladığı yolun tam kendisine bağlayın. İkinci parametre isteğe bağlıdır: `identity` (verilmezse `LUNIXI_*` değişkenlerinden oluşturulur), `env`, `writeLog(satır)`, `onFatal(olay)`.

## Kapının korumadığı durumlar

- **Asıl sunucuya doğrudan ulaşan agent.** Asıl sunucu internetten ya da agent'ın ulaşabildiği bir ağdan hâlâ erişilebiliyorsa agent kapıyı atlayabilir. Asıl sunucuyu yalnız kapının ulaşabileceği biçimde kapatmak sizin sorumluluğunuzdadır.
- **Argümanların anlamı.** Kapı tutarı, para birimini ve referansları yapılandırdığınız yollardan okur. Asıl sunucu başka bir alanı kullanıyorsa (örneğin tutarı başka bir argümandan alıyorsa) denetim yanlış değere yapılır. Eşlemeyi asıl sunucunun güncel belgesine göre yazın.
- **Gövdenin imzası.** Agent'ın imzası istek satırını ve ana bilgisayarı kapsar, gövdeyi kapsamaz; tutar yetki belgesine göre denetlenir.
- **TLS.** Kapı TLS sonlandırmaz; agent ile kapı arasındaki bağlantıyı kendi TLS uç noktanız korur.
- **Asıl sunucunun kendi davranışı.** Kapı asıl sunucunun yanıtını değiştirmez ve doğruluğunu denetlemez; yalnız başarılı mı, hatalı mı, belirsiz mi olduğuna göre ayrılan tutarı yönetir.
