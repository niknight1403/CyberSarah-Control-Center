/** Internal reference only: a checklist describes work; it does not mark it done. */
export const GROWTH_PILOT_REVIEW = {
  steps: [
    { id: "scope", title: "Umfang und Termin bestätigen", detail: "Nur einen Pilot gleichzeitig annehmen. Ziel, Kanal, Nutzungsrechte, Start und Liefertermin schriftlich festhalten. Erst nach beiderseitiger Zustimmung eine Einmalrechnung stellen, kein Abo." },
    { id: "production", title: "Inhalte erfassen und freigeben", detail: "Beiträge B01–B08 und Kurzvideos V01–V04 im Redaktionsplan erfassen. Dateilink, Liefertermin, Freigabe und tatsächliches Lieferdatum dokumentieren. Eine Korrekturrunde bündeln; nichts automatisch veröffentlichen." },
    { id: "acceptance", title: "Am Tag 30 abnehmen", detail: "Soll: 4 Videos, 8 Beiträge, 1 Redaktionsplan, 1 Abschlussbericht. Nur freigegebene und tatsächlich übergebene Inhalte zählen. Zeitaufwand, Kosten, Korrekturen und Kundenzufriedenheit festhalten." },
    { id: "economics", title: "Fortführung entscheiden", detail: "Nettoerlös abzüglich direkter Kosten und intern bewerteter Arbeitszeit prüfen. Reichweite nur bei vergleichbaren Messzeiträumen auswerten. Elite bleibt auf Anfrage." },
  ],
} as const;
