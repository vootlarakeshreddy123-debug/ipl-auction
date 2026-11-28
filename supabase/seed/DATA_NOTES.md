# players.json data notes

Rows: 182 (all players sold at the IPL 2025 mega auction, 24-25 Nov 2024). Includes all 12 marquee players. No unsold players included.

## Sources
- Wikipedia, List of 2025 IPL personnel changes (auction tables: country, role, base price, 2024 team, set grouping)
- CricTracker sold list (cross-check of base price/role; also the only source here for Moeen Ali and Satyanarayana Raju role)
- Cricket Addictor sold list and Free Press Journal (tie-breakers for base price)
- Mykhel uncapped-sold list (is_capped=false) and Mykhel wicketkeepers article (Pant role)
- LatestLY (Moeen Ali: England, all-rounder, 2 crore)
Pages were read via WebFetch summaries, not raw HTML.

## Coverage (of 182)
previous_team 134; is_capped 146 (true/false); category 172; country/role/base_price 182.
batting_style, bowling_style, ipl_experience_years: 0 (no source fetched stated them). stats: {} for all.

## Rules used
- Marquee = the 12 players of marquee sets M1/M2. Other overseas = 'Overseas'.
- Indians: capped/uncapped follows the IPL auction set label (Wikipedia set names, Mykhel uncapped list). This is the IPL's rule, not "ever played for India": Mohit Sharma, Karn Sharma, Karun Nair, Kuldeep Sen are listed uncapped but have India appearances.
- Overseas is_capped=true only for marquee/capped-set players; accelerated-round overseas = null (26), except Eshan Malinga (false, Mykhel).
- Role "Wicket-keeper" mapped to 'Wicketkeeper-Batter'.

## Left null / uncategorised (10 Indians, accelerated round)
Swapnil Singh, Abhinandan Singh (absent from Mykhel's uncapped list, no other source), and Manish Pandey, Shahbaz Ahmed, Deepak Hooda, Sai Kishore, Umran Malik, Ishant Sharma, Jaydev Unadkat, Jayant Yadav (no source states capped status). category and is_capped are null; fill before use if the schema requires them.

## Source disagreements (resolved by 2-of-3 majority)
- Nathan Ellis base: Wikipedia 100, CricTracker/CricketAddictor/FPJ 125 -> 125
- Marco Jansen: CricTracker 175, others 125 -> 125
- Mahipal Lomror: Wikipedia 30, others 50 -> 50
- Yash Thakur: CricTracker 40, others 30 -> 30
- Karim Janat: Wikipedia 30, CricTracker/CricketAddictor 75 -> 75
- Lungi Ngidi: Wikipedia 30, others 100 -> 100
- Matthew Breetzke: Wikipedia N/A, others 75 -> 75
- Role: CricTracker labels wicketkeepers as Batter; Wikipedia role used. Wikipedia lists Rishabh Pant as Batter in one table, Mykhel lists him a wicketkeeper -> Wicketkeeper-Batter.
- Sold price is not stored; Sameer Rizvi and others differ on sold price across sources (irrelevant here).

## Caveats
- Moeen Ali and Satyanarayana Raju are absent from the Wikipedia fetch; previous_team null. Raju's country (India) is inferred from the Mykhel uncapped list; FPJ/CricketAddictor name him "Venkata Satyanarayana Penmetsa" (assumed same player).
- Name variants: "Vaibhav Sooryavanshi"/"Suryavanshi", "Andre Siddarth"/"Siddharth", "Kulwant Khejroliya" etc.; Wikipedia spelling used.
- Not done: unsold auction-list players (target of 225+ not reached; nothing was padded).
