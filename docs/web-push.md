# Web Push op polish

Web Push staat alleen aan op `https://polish.jordy.beer` wanneer de Git-branch `polish` als Vercel Preview draait en de configuratie hieronder aanwezig is. Een preview zonder configuratie geeft `{"enabled":false}` terug op `GET /api/push`.

## Preview configureren

1. Koppel een bestaande **private** Vercel Blob-store uitsluitend aan de Preview-omgeving van dit project. Gebruik `BLOB_STORE_ID` met Vercel OIDC of `BLOB_READ_WRITE_TOKEN` voor diezelfde store. Gebruik geen store met productiedata. Controleer beschikbare Blob-, Queue- en Function-quota vóór activering.
2. Zet `PUSH_PREVIEW_ORIGIN` op `https://polish.jordy.beer`. Zet `PUSH_VAPID_SUBJECT` op een bestaand HTTPS-contactadres of een `mailto:`-adres. Gebruik `npx web-push generate-vapid-keys --json` lokaal en bewaar de sleutels in `PUSH_VAPID_PUBLIC_KEY` en `PUSH_VAPID_PRIVATE_KEY`. Houd de privésleutel uit chat, commits en logs. Beperk deze variabelen tot Preview op `polish`.
3. Zorg dat Vercel de systeemvariabelen `VERCEL_ENV` en `VERCEL_GIT_COMMIT_REF` beschikbaar maakt. Vercel Queues gebruikt de OIDC-identiteit van de deployment. De topic en private consumer staan in `vercel.json`. Een nieuwe Git Preview-deployment pakt de gewijzigde instellingen op.
4. Controleer `GET /api/push` op de polish-alias. `enabled: true` bevestigt dat de vereiste configuratie aanwezig is. Een geslaagde testmelding en een geplande melding op een echt toestel bevestigen de verbindingen met de providers.

[Vercel Blob SDK](https://vercel.com/docs/vercel-blob/using-blob-sdk) · [Vercel Queues](https://vercel.com/docs/queues/concepts) · [Apple Web Push](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)

## Planning en gegevens

- De browser registreert elk toestel na toestemming en bewaart een willekeurige sleutel voor synchronisatie en uitschrijven. Het serverrecord bevat alleen de hash, het pushabonnement en de lopende meldingen met teksten en tijden. De queue bevat alleen willekeurige, ondertekende identificatoren. Ruwe shifts, pauzehistoriek en accountgegevens gaan niet mee.
- Een nieuwe planning vervangt de oude. De consumer leest de laatste private Blob-versie en claimt een taak met een voorwaardelijke schrijfactie vóór verzending. Dezelfde taak kan daardoor maximaal één verzendpoging doen. Een onderbreking tussen claim en verzending kan een melding doen wegvallen. Meldingen die de provider al heeft aanvaard kunnen niet worden teruggeroepen.
- De queue rekent met hele seconden en maakt een taak op of na het geplande moment beschikbaar. De provider en het toestel bepalen wanneer de melding verschijnt. Timerwaarschuwingen vervallen uiterlijk na 30 seconden, pauzevoorstellen na 2 minuten en shifteinde na 5 minuten. Een waarschuwing kan eerder vervallen als ze niet meer relevant is. De server en de serviceworker controleren de vervaltijd. Er is geen garantie op het exacte tijdstip of geluid.
- Uitschrijven en providerstatus 404 of 410 verwijderen het toestelrecord. Inactieve records vervallen na 30 dagen sinds de laatste schrijfactie en worden tijdens de dagelijkse Blob-opruiming verwijderd. Vercel blijft taken aan de deployment sturen die ze heeft gepubliceerd, ook na een nieuwere deployment. Bewaar de previewconfiguratie en VAPID-sleutels zolang die taken nog kunnen lopen. Sleutelrotatie vereist opnieuw aanmelden op toestellen.

## Korte toesteltest

1. Open de polish-preview op een iPhone met iOS 16.4 of nieuwer, voeg break. toe aan het beginscherm en open de app vanaf dat scherm. Schakel meldingen in en stuur een testmelding. Herhaal de registratie en testmelding in Chrome.
2. Gebruik een synthetische shift. Start een pauze zodat een ingeschakelde timerwaarschuwing binnen enkele minuten valt. Sluit de app en vergrendel de iPhone. Controleer of de melding binnen haar geldigheidsvenster verschijnt en open de app opnieuw om op dubbele meldingen te controleren.
3. Herhaal de timerproef, stop de pauze nu vóór de waarschuwing en vergrendel opnieuw. Er hoort geen timerwaarschuwing meer te verschijnen. Schakel meldingen uit en controleer dat nieuwe meldingen uitblijven.
