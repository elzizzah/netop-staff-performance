// Turns appraisal evidence into training recommendations.
// Evidence = what managers wrote under "development areas", what staff wrote under "skill shortages",
// and competencies a manager rated low (average "Sometimes" or below). Pure code, no database.

export type Training = {
  id: string;
  title: string;
  covers: string; // what the course should teach
  format: string; // suggested way to run it
  words: RegExp; // phrases in comments that point to this training
  competencies: string[]; // NETOP competency groups that point to this training when rated low
};

export const TRAININGS: Training[] = [
  { id: 'excel', title: 'Excel, Power BI & Microsoft Office', covers: 'Formulas, pivot tables, charts, Power BI dashboards, Word and PowerPoint for daily work.',
    format: 'Hands-on class at the computer, 2 days', words: /\b(excel|power ?bi|microsoft|ms office|office tools?|powerpoint|word processing|spreadsheet|digital literacy|computer skills?)\b/i, competencies: [] },
  { id: 'data', title: 'Data analysis & reporting', covers: 'Reading transaction data, spotting trends, building clear reports and owning them end to end.',
    format: 'Workshop with NETOP data, 1–2 days', words: /\b(analytic\w*|data analysis|analys\w*|reports?|reporting|record[- ]?keeping|documentation|performance monitoring|transaction trends?|metrics)\b/i, competencies: [] },
  { id: 'time', title: 'Time management & task follow-up', covers: 'Planning the day, prioritising, meeting turnaround time (TAT), following tasks through to the end.',
    format: 'Half-day workshop + manager follow-up', words: /\b(time management|time-management|punctual\w*|deadlines?|tat|turn ?around|follow[- ]?ups?|following up|follow(ing)? through|task management|prioriti\w*|organi[sz]\w*|planning)\b/i, competencies: ['Planning & Organization', 'Self Management'] },
  { id: 'detail', title: 'Attention to detail & quality of work', covers: 'Checking work before submission, avoiding repeat jobs and errors, quality standards.',
    format: 'Half-day workshop with real error cases', words: /\b(attention to det\w*|detail\w*|detial\w*|accura\w*|errors?|mistakes?|quality|thorough\w*|repeat jobs?)\b/i, competencies: ['Passion for Excellence'] },
  { id: 'comm', title: 'Communication & report writing', covers: 'Clear emails and reports, presenting to clients and managers, listening, asking for help early.',
    format: '1-day workshop', words: /\b(communicat\w*|presentation\w*|present(ing)?|writing|written|email\w*|speak\w*|listen\w*|ask(ing)? for help)\b/i, competencies: ['Communication'] },
  { id: 'lead', title: 'Leadership & people management', covers: 'Leading a team, delegation, coaching juniors ("downlines"), giving feedback, decision-making.',
    format: 'Leadership programme, 2 days + coaching', words: /\b(leader\w*|delegat\w*|downlines?|supervis\w*|people management|manag(e|ing) (people|staff|team)|mentor\w*|coach\w*|decision[- ]making)\b/i, competencies: ['Team work'] },
  { id: 'tech', title: 'Technical skills: POS terminals, repair & tools', covers: 'Terminal repair and troubleshooting, configuration tools, network and software skills for the role.',
    format: 'Practical lab sessions by senior engineers', words: /\b(technical|repairs?|terminals?|termial\w*|tools?|troubleshoot\w*|hardware|software|network\w*|configuration|upskill\w*|pos|product knowledge|technicalit\w*)\b/i, competencies: ['Technical Development'] },
  { id: 'customer', title: 'Customer & merchant service', covers: 'Handling banks and merchants, customer retention, complaints, service standards (SLA).',
    format: '1-day workshop with role-play', words: /\b(customers?|merchants?|clients?|retention|satisf\w*|complain\w*|service delivery|sla|banks?|relationship management|relationships?)\b/i, competencies: ['Service Delivery'] },
  { id: 'sales', title: 'Sales, business development & market intelligence', covers: 'Finding leads, converting them, growing accounts, knowing the market and competitors.',
    format: 'Sales workshop + field coaching', words: /\b(sales|selling|leads?|conversion|market\w*|business development|growth|acquisition|targets?|prospect\w*|negotiat\w*)\b/i, competencies: [] },
  { id: 'problem', title: 'Problem-solving & critical thinking', covers: 'Finding root causes, analysing options, making sound decisions under pressure.',
    format: 'Half-day workshop with case studies', words: /\b(problem[- ]solving|critical thinking|analytical|root cause|solutions?|decision)\b/i, competencies: ['Problem Solving'] },
  { id: 'initiative', title: 'Initiative, ownership & proactivity', covers: 'Spotting problems early, suggesting improvements, owning tasks without waiting to be told.',
    format: 'Workshop + goals agreed with the manager', words: /\b(proactiv\w*|initiative|ownership|owning|own(ing)? (the )?(task|report|responsibilit)\w*|self[- ]motivat\w*|step up|go the extra)\b/i, competencies: ['Proactivity'] },
  { id: 'strategy', title: 'Strategic planning & financial awareness', covers: 'Setting plans and budgets, cost savings, reading financial numbers, strategic decisions.',
    format: 'Management workshop, 1 day', words: /\b(strateg\w*|financ\w*|budget\w*|cost[- ]?sav\w*|costs?|profit\w*|acumen)\b/i, competencies: [] },
  { id: 'ethics', title: 'Work ethics, attitude & conduct', covers: 'NETOP values, integrity, policies, emotional control (e.g. anger management) and professional conduct.',
    format: 'Short session, all staff', words: /\b(ethic\w*|integrity|values?|compliance|polic(y|ies)|conduct|discipline|anger|temper\w*|attitude|emotion\w*)\b/i, competencies: ['Ethics/Values'] },
];

const NOTHING = /^\s*(n\/?a|nil|none|no(ne)?\.?|-+|\.|nothing|not applicable)\s*$/i;

/** Which trainings a piece of text points to. */
export function trainingsFor(text: string | null | undefined): string[] {
  if (!text || NOTHING.test(text)) return [];
  return TRAININGS.filter((t) => t.words.test(text)).map((t) => t.id);
}
/** The training for a low-rated competency group, if any. */
export function trainingForCompetency(grp: string): string | null {
  return TRAININGS.find((t) => t.competencies.includes(grp))?.id ?? null;
}
export const hasText = (text: string | null | undefined) => !!text && !NOTHING.test(text);
