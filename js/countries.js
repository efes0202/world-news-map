// ISO 3166-1 numeric id (as used by world-atlas) -> ISO2, GDELT (FIPS 10-4) code, display name.
// Countries not listed here are still clickable: we then query GDELT by the map's country name.
const T = `056 BE BE Belgium|528 NL NL Netherlands|840 US US United States|826 GB UK United Kingdom|250 FR FR France|276 DE GM Germany|792 TR TU Turkey|643 RU RS Russia|804 UA UP Ukraine|376 IL IS Israel|634 QA QA Qatar|156 CN CH China|356 IN IN India|076 BR BR Brazil|124 CA CA Canada|036 AU AS Australia|724 ES SP Spain|380 IT IT Italy|392 JP JA Japan|410 KR KS South Korea|364 IR IR Iran|484 MX MX Mexico|616 PL PL Poland|032 AR AR Argentina|818 EG EG Egypt|682 SA SA Saudi Arabia|784 AE AE United Arab Emirates|710 ZA SF South Africa|566 NG NI Nigeria|404 KE KE Kenya|586 PK PK Pakistan|360 ID ID Indonesia|764 TH TH Thailand|704 VN VM Vietnam|608 PH RP Philippines|752 SE SW Sweden|578 NO NO Norway|208 DK DA Denmark|246 FI FI Finland|756 CH SZ Switzerland|040 AT AU Austria|620 PT PO Portugal|300 GR GR Greece|372 IE EI Ireland|203 CZ EZ Czechia|348 HU HU Hungary|642 RO RO Romania|100 BG BU Bulgaria|368 IQ IZ Iraq|760 SY SY Syria|422 LB LE Lebanon|400 JO JO Jordan|004 AF AF Afghanistan|050 BD BG Bangladesh|144 LK CE Sri Lanka|524 NP NP Nepal|504 MA MO Morocco|012 DZ AG Algeria|788 TN TS Tunisia|231 ET ET Ethiopia|288 GH GH Ghana|170 CO CO Colombia|152 CL CI Chile|604 PE PE Peru|862 VE VE Venezuela|192 CU CU Cuba|554 NZ NZ New Zealand|458 MY MY Malaysia|158 TW TW Taiwan|112 BY BO Belarus|398 KZ KZ Kazakhstan|688 RS RI Serbia|191 HR HR Croatia|703 SK LO Slovakia|440 LT LH Lithuania|428 LV LG Latvia|233 EE EN Estonia|268 GE GG Georgia|051 AM AM Armenia|031 AZ AJ Azerbaijan|887 YE YM Yemen|434 LY LY Libya|729 SD SU Sudan|408 KP KN North Korea|180 CD CG DR Congo|800 UG UG Uganda|834 TZ TZ Tanzania|586 PK PK Pakistan`;

export const COUNTRIES = {};
for (const row of T.split('|')) {
  const [id, iso2, fips, ...name] = row.split(' ');
  COUNTRIES[id] = { id, iso2, fips, name: name.join(' ') };
}
// ISO2 -> country record
export const BY_ISO2 = Object.fromEntries(Object.values(COUNTRIES).map(c => [c.iso2, c]));

export function flag(iso2) {
  if (!iso2 || iso2.length !== 2) return '🌐';
  return String.fromCodePoint(...[...iso2.toUpperCase()].map(ch => 127397 + ch.charCodeAt(0)));
}
