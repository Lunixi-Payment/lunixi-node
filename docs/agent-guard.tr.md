# Agent koruması (MCP araçları)

Bir yapay zekâ agent'ı API'nizi ya da kendi MCP sunucunuzdaki bir aracı çağırdığında tarayıcı yoktur. Node SDK'sı bu çağrı için iki parça sunar:

- `client.identity.agents.verify()`: sunucunuza gelen isteğin HTTP mesaj imzasını ve isterseniz bir yetki belgesini Lunixi'ye doğrulatır. Yanıt **kanıttır**; izin ya da ret kararı değildir ve ödeme başlatmaz.
- `withAgentGuard(handler, options)`: bu doğrulamayı aracınızın işleyicisinin önüne koyar. Kararı **sizin kuralınız** (`policy`) verir.

Yetki belgesi (`client.identity.agentMandates`), müşterinizin agent'a verdiği izni kaydeder: hangi müşteri (yalnız anahtarlı özeti saklanır), hangi agent, işlem başına ve toplam üst sınır (küçük birimde tam sayı metni, örneğin `"50000"`), geçerlilik süresi.

## Bilmeniz gerekenler

- **Varsayılan kural yoktur.** `policy` vermezseniz koruma kurulmaz. Kuralınız `AgentGuardDecision.allow()`, `deny(neden)` ya da `requireConfirmation(neden)` döndürür; işleyici yalnız `allow` olduğunda çalışır.
- **`onVerifyError` varsayılanı `'deny'`dır.** Doğrulama çağrısı ağ, zaman aşımı, 5xx, 429 ya da süren bir istek nedeniyle sonuçlanmazsa araç çağrısı reddedilir. `'allow'` seçerseniz kuralınız yine çalışır ve `evidence.verification` değerini `null` olarak görür. Reddedilen bir istek (400, 409 çakışma, 401/403) her durumda reddedilir.
- Agent doğrulanamadıysa bu bir hata değildir: yanıt `agent.classification: 'verification_failed'` ya da `'none'` taşır ve kararı kuralınız verir.
- Kanıt olarak yalnız HTTP mesaj imzası kabul edilir. İmza istek satırını ve alan adını kapsar, gövdeyi kapsamaz; tutar sizin kodunuzdan gelir ve yetki belgesiyle karşılaştırılır. `authority`, identity için kullandığınız etkin yayınlanabilir anahtarın izinli kökenlerinden biri olmalıdır.
- Her araç çağrısı için kararlı bir idempotency anahtarı üretilir (araç adı, sizin verdiğiniz çağrı kimliği ve argümanlar). Aynı çağrı yeniden denendiğinde aynı anahtar gider; yetki belgesinden ikinci kez düşülmez. MCP kararlı bir çağrı kimliği vermez; `callId` değerini kendi verinizden (örneğin müşteri ve sipariş referansı) üretin ve aynı anahtarı başlattığınız ödemede de kullanın.
- `consume: true` ile belge doğrulama sırasında, kuralınız çalışmadan önce düşülür; sonradan verilen ret düşülen tutarı geri vermez. Düşümü yalnız kuralınızın izin verebileceği durumlarda isteyin.
- **stdio sınırı:** stdio taşımasında HTTP başlığı yoktur. `stdioProofExtractor()` kanıt göndermez; agent'ın kimliği doğrulanamaz ve yetki belgesi yalnız okunur, düşülmez. İstemcinin iletide kendisi hakkında söyledikleri kanıt sayılmaz. Doğrulanmamış bir stdio çağrısının ne yapabileceğine kuralınızda siz karar verirsiniz.
- İmzalı kanıt (`proof.token`) ve imzalı belge (`documentJws`) yalnız asimetrik anahtarla imzalandıklarında döner (`proof.verifiable: true`, `documentVerifiable: true`). Aksi hâlde `verifiable: false` döner ve imzalı kopya verilmez.
- Koruma log'a hiçbir şey yazmaz; imza başlıkları, yetki belgesi ve araç argümanları hata iletilerine girmez.

Örnek: `samples/11-agent-guard`.
