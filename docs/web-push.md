# Web Push

Web Push hoort bij één adres per omgeving. `polish` gebruikt `https://polish.jordy.beer` op Vercel Preview. `main` gebruikt `https://break.jordy.beer` op Vercel Production. Zonder passende configuratie geeft `GET /api/push` op het betreffende adres `{"enabled":false}` terug.

## Vercel configureren

1. Gebruik een **private** Vercel Blob-store. Configureer `BLOB_STORE_ID` voor de OIDC-identiteit van de omgeving, of gebruik `BLOB_READ_WRITE_TOKEN` voor de store. De opslagpaden zijn `break-polish-web-push/v1/devices/` voor Preview en `break-production-web-push/v1/devices/` voor Production.
2. Zet `PUSH_PREVIEW_ORIGIN` op `https://polish.jordy.beer` in Preview voor `polish`. Zet `PUSH_PRODUCTION_ORIGIN` op `https://break.jordy.beer` in Production. Configureer per omgeving `PUSH_VAPID_SUBJECT` met een HTTPS-contactadres of een `mailto:`-adres, en `PUSH_VAPID_PUBLIC_KEY` en `PUSH_VAPID_PRIVATE_KEY` met een eigen VAPID-paar. Genereer het paar lokaal met `npx web-push generate-vapid-keys --json` en houd de privésleutel uit chat, commits en logs.
3. Maak de Vercel-systeemvariabelen `VERCEL_ENV` en `VERCEL_GIT_COMMIT_REF` beschikbaar. Vercel Queues gebruikt de OIDC-identiteit van de deployment en levert taken aan dezelfde deployment die ze plant. De topic en private consumer staan in `vercel.json`. Een nieuwe Git-deployment neemt de instellingen over.
4. Controleer `GET /api/push` via het bijbehorende adres. `enabled: true` bevestigt de configuratie. Test daarna registratie, een directe testmelding en een geplande melding.

[Vercel Blob SDK](https://vercel.com/docs/vercel-blob/using-blob-sdk) · [Vercel Queues](https://vercel.com/docs/queues/concepts) · [Apple Web Push](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)

## Planning en gegevens

- De browser registreert elk toestel na toestemming en bewaart een willekeurige sleutel voor synchronisatie en uitschrijven. Het serverrecord bevat alleen de hash, het pushabonnement en de lopende meldingen met teksten en tijden. De queue bevat alleen willekeurige, ondertekende identificatoren. Ruwe shifts, pauzehistoriek en accountgegevens gaan niet mee.
- Een nieuwe planning vervangt de oude. De consumer leest de laatste private Blob-versie en claimt een taak met een voorwaardelijke schrijfactie vóór verzending. Dezelfde taak kan daardoor maximaal één verzendpoging doen. Een onderbreking tussen claim en verzending kan een melding doen wegvallen. Meldingen die de provider al heeft aanvaard kunnen niet worden teruggeroepen.
- De queue rekent met hele seconden en maakt een taak op of na het geplande moment beschikbaar. De provider en het toestel bepalen wanneer de melding verschijnt. Timerwaarschuwingen vervallen uiterlijk na 30 seconden, pauzevoorstellen na 2 minuten en shifteinde na 5 minuten. Een waarschuwing kan eerder vervallen als ze niet meer relevant is. De server en de serviceworker controleren de vervaltijd. Er is geen garantie op het exacte tijdstip of geluid.
- Uitschrijven en providerstatus 404 of 410 verwijderen het toestelrecord. Inactieve records vervallen na 30 dagen sinds de laatste schrijfactie en worden tijdens de dagelijkse Blob-opruiming verwijderd. Vercel blijft taken aan de deployment sturen die ze heeft gepubliceerd, ook na een nieuwere deployment. Bewaar de previewconfiguratie en VAPID-sleutels zolang die taken nog kunnen lopen. Sleutelrotatie vereist opnieuw aanmelden op toestellen.

## Korte toesteltest

1. Open het te testen adres op een iPhone met iOS 16.4 of nieuwer, voeg break. toe aan het beginscherm en open die installatie. Zet meldingen aan bij Instellingen → Meldingen en kies **Testmelding sturen**. Herhaal de registratie en testmelding in Chrome.
2. Gebruik een synthetische shift. Start een pauze zodat een ingeschakelde timerwaarschuwing binnen enkele minuten valt. Sluit de app en vergrendel de iPhone. Controleer of de melding binnen haar geldigheidsvenster verschijnt en open de app opnieuw om op dubbele meldingen te controleren.
3. Herhaal de timerproef, stop de pauze nu vóór de waarschuwing en vergrendel opnieuw. Er hoort geen timerwaarschuwing meer te verschijnen.
4. Kies **Herkoppelen** in Meldingen. Zodra het toestel is losgekoppeld, tik je op **Meldingen opnieuw koppelen** en stuur je een testmelding. Kies daarna **Uitschakelen** en controleer dat nieuwe meldingen uitblijven.

De private Pushtest met wachttijd en foutlog blijft via `polish.jordy.beer` beschikbaar met de bestaande toegangscode.
