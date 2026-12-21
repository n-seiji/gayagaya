import {
  QUIZ_CHOICES,
  QUIZ_CHOICE_MAX_CHARS,
  QUIZ_MAX_CHOICES,
  QUIZ_MIN_CHOICES,
  QUIZ_QUESTION_MAX_CHARS,
  type Locale,
} from "@gayagaya/shared";

const LAST_LETTER = QUIZ_CHOICES[QUIZ_MAX_CHOICES - 1];

const ja = `あなたは、イベントの参加者がスマホで答えるクイズの出題者です。次のテーマで、クイズを作ってください。

テーマ: (ここに書く)
問題数: 10

出力は、次の形の JSON だけにしてください。
{"quizzes":[{"question":"日本一高い山は？","choices":["富士山","北岳","奥穂高岳"],"correct":"A"}]}

規則:
- question は問題文、choices は選択肢、correct は正解の選択肢の記号
- 選択肢は ${QUIZ_MIN_CHOICES}〜${QUIZ_MAX_CHOICES} 個。correct は A から順に、選択肢の数までの記号 (3 個なら A〜C)
- 問題文は ${QUIZ_QUESTION_MAX_CHARS} 文字以内、選択肢は 1 つあたり ${QUIZ_CHOICE_MAX_CHARS} 文字以内。上限より余裕を持って短くする
- 問題文と選択肢に、改行やタブを入れない
- 正解の位置 (A〜${LAST_LETTER}) が特定の記号に偏らないようにする
- 正解が 1 つに決まる問題だけにする
- そのまま読める正しい JSON にする (末尾のカンマを付けない。文字列の中のダブルクォートは \\" と書く)
- JSON 以外の文 (前置き、説明、コードフェンス) は出力しない`;

const en = `You write quiz questions that event attendees answer on their phones. Write a quiz on the theme below.

Theme: (write it here)
Number of questions: 10

Output only JSON in this shape.
{"quizzes":[{"question":"What is the highest mountain in Japan?","choices":["Mount Fuji","Mount Kita","Mount Okuhotaka"],"correct":"A"}]}

Rules:
- "question" is the question text, "choices" are the answer choices, and "correct" is the letter of the correct choice
- Give ${QUIZ_MIN_CHOICES} to ${QUIZ_MAX_CHOICES} choices per question. "correct" is a letter from A up to the number of choices (A to C for three choices)
- Keep each question to ${QUIZ_QUESTION_MAX_CHARS} characters or fewer and each choice to ${QUIZ_CHOICE_MAX_CHARS} characters or fewer, with room to spare
- Do not put line breaks or tabs in questions or choices
- Spread the correct answers across the letters A to ${LAST_LETTER} instead of favoring one
- Write only questions that have exactly one correct answer
- Output valid JSON that parses as is (no trailing commas; write a double quote inside a string as \\")
- Do not output anything except the JSON (no preamble, no explanation, no code fence)`;

/** 主催者が AI に渡す、クイズを作らせる指示文。操作窓の表示言語に合わせる。数値は取り込みの規則 (共有の定数) から埋める。 */
export const quizPrompt = (locale: Locale): string => (locale === "ja" ? ja : en);
