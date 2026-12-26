const ALL_SPORTS = ["football", "cricket", "basketball", "volleyball"];

export const TESTERS = [
  {
    key: "manish",
    name: "Manish",
    organizerSports: [...ALL_SPORTS],
    scorerLabel: "Football live match",
  },
  {
    key: "ashutosh",
    name: "Ashutosh",
    organizerSports: [...ALL_SPORTS],
    scorerLabel: "Cricket live match",
  },
  {
    key: "ansh",
    name: "Ansh",
    organizerSports: [...ALL_SPORTS],
    scorerLabel: "Basketball live match",
  },
  {
    key: "aman",
    name: "Aman",
    organizerSports: [...ALL_SPORTS],
    scorerLabel: "Volleyball live match",
  },
  {
    key: "anurag",
    name: "Anurag",
    organizerSports: [...ALL_SPORTS],
    scorerLabel: "Paused review cricket match",
  },
];

export const TESTER_ACCOUNTS = TESTERS.flatMap((t) => [
  {
    testerKey: t.key,
    role: "participant",
    email: `${t.key}.participant@arenaflow.test`,
    displayName: t.name,
    approvedSports: [],
  },
  {
    testerKey: t.key,
    role: "organizer",
    email: `${t.key}.organizer@arenaflow.test`,
    displayName: `${t.name} (Organizer)`,
    approvedSports: t.organizerSports,
  },
  {
    testerKey: t.key,
    role: "participant",
    isScorer: true,
    email: `${t.key}.scorer@arenaflow.test`,
    displayName: `${t.name} (Scorer)`,
    approvedSports: [],
  },
]);

export const SPORT_ROLES = {
  football: ["Goalkeeper", "Defender", "Midfielder", "Forward"],
  cricket: ["Batter", "Bowler", "All-rounder", "Wicketkeeper"],
  basketball: ["Guard", "Forward", "Center"],
  volleyball: ["Setter", "Outside hitter", "Opposite", "Middle blocker", "Libero"],
};

const p = (displayName, jerseyNumber, role) => ({ displayName, jerseyNumber, role });

export const TEAMS_BY_SPORT = {
  cricket: [
    {
      ownerKey: "manish",
      name: "Mumbai Mavericks",
      players: [
        p("Rohit Sharma", 45, "Batter"),
        p("Ishan Kishan", 32, "Wicketkeeper"),
        p("Suryakumar Yadav", 63, "Batter"),
        p("Tilak Varma", 9, "Batter"),
        p("Hardik Pandya", 33, "All-rounder"),
        p("Tim David", 21, "Batter"),
        p("Ravindra Jadeja", 8, "All-rounder"),
        p("Jasprit Bumrah", 93, "Bowler"),
        p("Trent Boult", 18, "Bowler"),
        p("Mohammed Shami", 11, "Bowler"),
        p("Yuzvendra Chahal", 3, "Bowler"),
      ],
      captainIndex: 0,
      keeperIndex: 1,
      bowlerIndices: [4, 6, 7, 8, 9, 10],
    },
    {
      ownerKey: "ashutosh",
      name: "Bengaluru Challengers",
      players: [
        p("Virat Kohli", 18, "Batter"),
        p("Faf du Plessis", 13, "Batter"),
        p("Rajat Patidar", 97, "Batter"),
        p("Glenn Maxwell", 32, "All-rounder"),
        p("Dinesh Karthik", 19, "Wicketkeeper"),
        p("Cameron Green", 42, "All-rounder"),
        p("Ravichandran Ashwin", 99, "All-rounder"),
        p("Mohammed Siraj", 73, "Bowler"),
        p("Josh Hazlewood", 38, "Bowler"),
        p("Arshdeep Singh", 2, "Bowler"),
        p("Kuldeep Yadav", 23, "Bowler"),
      ],
      captainIndex: 0,
      keeperIndex: 4,
      bowlerIndices: [3, 5, 6, 7, 8, 9, 10],
    },
    {
      ownerKey: "ansh",
      name: "Chennai Kings",
      players: [
        p("MS Dhoni", 7, "Wicketkeeper"),
        p("Ruturaj Gaikwad", 31, "Batter"),
        p("Devon Conway", 88, "Batter"),
        p("Ajinkya Rahane", 27, "Batter"),
        p("Shivam Dube", 25, "All-rounder"),
        p("Moeen Ali", 18, "All-rounder"),
        p("Axar Patel", 20, "All-rounder"),
        p("Deepak Chahar", 90, "Bowler"),
        p("Matheesha Pathirana", 81, "Bowler"),
        p("Bhuvneshwar Kumar", 15, "Bowler"),
        p("Harshal Patel", 23, "Bowler"),
      ],
      captainIndex: 0,
      keeperIndex: 0,
      bowlerIndices: [4, 5, 6, 7, 8, 9, 10],
    },
    {
      ownerKey: "aman",
      name: "Delhi Titans",
      players: [
        p("Rishabh Pant", 17, "Wicketkeeper"),
        p("Shubman Gill", 77, "Batter"),
        p("KL Rahul", 1, "Batter"),
        p("Shreyas Iyer", 41, "Batter"),
        p("Marcus Stoinis", 16, "All-rounder"),
        p("Rashid Khan", 19, "All-rounder"),
        p("Nitish Reddy", 24, "All-rounder"),
        p("Kagiso Rabada", 25, "Bowler"),
        p("Pat Cummins", 30, "Bowler"),
        p("Mitchell Starc", 56, "Bowler"),
        p("Varun Chakravarthy", 29, "Bowler"),
      ],
      captainIndex: 0,
      keeperIndex: 0,
      bowlerIndices: [4, 5, 6, 7, 8, 9, 10],
    },
  ],
  football: [
    {
      ownerKey: "manish",
      name: "Blue Tigers FC",
      players: [
        p("Gurpreet Singh Sandhu", 1, "Goalkeeper"),
        p("Sandesh Jhingan", 5, "Defender"),
        p("Anwar Ali", 4, "Defender"),
        p("Akash Mishra", 3, "Defender"),
        p("Anirudh Thapa", 7, "Midfielder"),
        p("Sahal Abdul Samad", 18, "Midfielder"),
        p("Brandon Fernandes", 10, "Midfielder"),
        p("Lallianzuala Chhangte", 17, "Forward"),
        p("Sunil Chhetri", 11, "Forward"),
        p("Manvir Singh", 9, "Forward"),
        p("Liston Colaco", 16, "Forward"),
      ],
    },
    {
      ownerKey: "ashutosh",
      name: "Madrid Royals",
      players: [
        p("Thibaut Courtois", 1, "Goalkeeper"),
        p("Dani Carvajal", 2, "Defender"),
        p("Antonio Rudiger", 22, "Defender"),
        p("Eder Militao", 3, "Defender"),
        p("Jude Bellingham", 5, "Midfielder"),
        p("Luka Modric", 10, "Midfielder"),
        p("Federico Valverde", 8, "Midfielder"),
        p("Toni Kroos", 18, "Midfielder"),
        p("Vinicius Jr", 7, "Forward"),
        p("Kylian Mbappe", 9, "Forward"),
        p("Rodrygo", 11, "Forward"),
      ],
    },
    {
      ownerKey: "ansh",
      name: "Catalan Strikers",
      players: [
        p("Marc-Andre ter Stegen", 1, "Goalkeeper"),
        p("Jules Kounde", 23, "Defender"),
        p("Ronald Araujo", 4, "Defender"),
        p("Jordi Alba", 18, "Defender"),
        p("Pedri", 8, "Midfielder"),
        p("Gavi", 6, "Midfielder"),
        p("Frenkie de Jong", 21, "Midfielder"),
        p("Kevin De Bruyne", 17, "Midfielder"),
        p("Lionel Messi", 10, "Forward"),
        p("Robert Lewandowski", 9, "Forward"),
        p("Lamine Yamal", 19, "Forward"),
      ],
    },
    {
      ownerKey: "aman",
      name: "Manchester Reds",
      players: [
        p("Alisson Becker", 1, "Goalkeeper"),
        p("Virgil van Dijk", 4, "Defender"),
        p("Trent Alexander-Arnold", 66, "Defender"),
        p("Ruben Dias", 3, "Defender"),
        p("Bruno Fernandes", 8, "Midfielder"),
        p("Declan Rice", 41, "Midfielder"),
        p("Martin Odegaard", 10, "Midfielder"),
        p("Bukayo Saka", 7, "Forward"),
        p("Erling Haaland", 9, "Forward"),
        p("Mohamed Salah", 11, "Forward"),
        p("Cristiano Ronaldo", 17, "Forward"),
      ],
    },
  ],
  basketball: [
    {
      ownerKey: "manish",
      name: "LA Legends",
      players: [
        p("LeBron James", 23, "Forward"),
        p("Anthony Davis", 3, "Center"),
        p("Austin Reaves", 15, "Guard"),
        p("D'Angelo Russell", 1, "Guard"),
        p("Rui Hachimura", 28, "Forward"),
        p("Kyrie Irving", 11, "Guard"),
        p("Bam Adebayo", 13, "Center"),
        p("Jaylen Brown", 7, "Forward"),
      ],
    },
    {
      ownerKey: "ashutosh",
      name: "Bay Warriors",
      players: [
        p("Stephen Curry", 30, "Guard"),
        p("Draymond Green", 23, "Forward"),
        p("Klay Thompson", 11, "Guard"),
        p("Andrew Wiggins", 22, "Forward"),
        p("Kevon Looney", 5, "Center"),
        p("Chris Paul", 3, "Guard"),
        p("Jonathan Kuminga", 10, "Forward"),
        p("Kevin Durant", 35, "Forward"),
      ],
    },
    {
      ownerKey: "ansh",
      name: "Denver Peaks",
      players: [
        p("Nikola Jokic", 15, "Center"),
        p("Jamal Murray", 27, "Guard"),
        p("Aaron Gordon", 50, "Forward"),
        p("Michael Porter Jr", 1, "Forward"),
        p("Kentavious Caldwell-Pope", 5, "Guard"),
        p("Luka Doncic", 77, "Guard"),
        p("Jayson Tatum", 4, "Forward"),
        p("Giannis Antetokounmpo", 34, "Forward"),
      ],
    },
    {
      ownerKey: "aman",
      name: "Boston Greens",
      players: [
        p("Derrick White", 9, "Guard"),
        p("Jrue Holiday", 4, "Guard"),
        p("Kristaps Porzingis", 8, "Center"),
        p("Al Horford", 42, "Center"),
        p("Devin Booker", 1, "Guard"),
        p("Shai Gilgeous-Alexander", 2, "Guard"),
        p("Donovan Mitchell", 45, "Guard"),
        p("Anthony Edwards", 5, "Guard"),
      ],
    },
  ],
  volleyball: [
    {
      ownerKey: "manish",
      name: "Tokyo Spikers",
      players: [
        p("Yuji Nishida", 1, "Opposite"),
        p("Yuki Ishikawa", 14, "Outside hitter"),
        p("Ran Takahashi", 12, "Outside hitter"),
        p("Masahiro Sekita", 8, "Setter"),
        p("Taishi Onodera", 2, "Middle blocker"),
        p("Akihiro Yamauchi", 6, "Middle blocker"),
        p("Tomohiro Yamamoto", 20, "Libero"),
      ],
      liberoIndex: 6,
    },
    {
      ownerKey: "ashutosh",
      name: "Rio Blockers",
      players: [
        p("Bruno Rezende", 1, "Setter"),
        p("Ricardo Lucarelli", 18, "Outside hitter"),
        p("Yoandy Leal", 9, "Outside hitter"),
        p("Lucas Saatkamp", 16, "Middle blocker"),
        p("Flavio Gualberto", 23, "Middle blocker"),
        p("Alan Souza", 21, "Opposite"),
        p("Thales Hoss", 17, "Libero"),
      ],
      liberoIndex: 6,
    },
    {
      ownerKey: "ansh",
      name: "Paris Flyers",
      players: [
        p("Antoine Brizard", 11, "Setter"),
        p("Earvin N'Gapeth", 9, "Outside hitter"),
        p("Trevor Clevenot", 17, "Outside hitter"),
        p("Barthelemy Chinenyeze", 1, "Middle blocker"),
        p("Nicolas Le Goff", 14, "Middle blocker"),
        p("Jean Patry", 4, "Opposite"),
        p("Jenia Grebennikov", 2, "Libero"),
      ],
      liberoIndex: 6,
    },
    {
      ownerKey: "aman",
      name: "Warsaw Aces",
      players: [
        p("Marcin Janusz", 19, "Setter"),
        p("Wilfredo Leon", 9, "Outside hitter"),
        p("Tomasz Fornal", 21, "Outside hitter"),
        p("Jakub Kochanowski", 15, "Middle blocker"),
        p("Norbert Huber", 99, "Middle blocker"),
        p("Bartosz Kurek", 6, "Opposite"),
        p("Pawel Zatorski", 17, "Libero"),
      ],
      liberoIndex: 6,
    },
  ],
};

export function validateSeedData() {
  const errors = [];
  if (TESTER_ACCOUNTS.length !== 15) {
    errors.push(`Expected 15 accounts, got ${TESTER_ACCOUNTS.length}`);
  }
  const emails = new Set();
  for (const acc of TESTER_ACCOUNTS) {
    if (emails.has(acc.email)) errors.push(`Duplicate email: ${acc.email}`);
    emails.add(acc.email);
  }
  for (const [sport, teams] of Object.entries(TEAMS_BY_SPORT)) {
    const allowed = new Set(SPORT_ROLES[sport]);
    for (const team of teams) {
      const jerseys = new Set();
      for (const pl of team.players) {
        if (!Number.isInteger(pl.jerseyNumber) || pl.jerseyNumber < 1 || pl.jerseyNumber > 99) {
          errors.push(`${sport}/${team.name}: invalid jersey ${pl.jerseyNumber} for ${pl.displayName}`);
        }
        if (jerseys.has(pl.jerseyNumber)) {
          errors.push(`${sport}/${team.name}: duplicate jersey ${pl.jerseyNumber}`);
        }
        jerseys.add(pl.jerseyNumber);
        if (!allowed.has(pl.role)) {
          errors.push(`${sport}/${team.name}: invalid role ${pl.role} for ${pl.displayName}`);
        }
      }
    }
  }
  return errors;
}
