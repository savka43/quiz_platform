import type { Answer, PracticeQuestion } from './answers'

export default function AnswerFields({ question: q, answer, lockSelection, onChange }: { question: PracticeQuestion; answer: Answer; lockSelection: boolean; onChange: (answer: Answer) => void }) {
  if (q.question_type === 'single_choice' || q.question_type === 'multiple_choice') return <div className="practice-options">
    <p className="hint">{q.question_type === 'single_choice' ? 'Выбери один вариант' : 'Выбери все подходящие варианты'}</p>
    {q.options.map(option => {
      const selected = answer.selected_option_ids.includes(option.id)
      return <label className={`practice-option ${selected ? 'selected' : ''}`} key={option.id}>
        <input type={q.question_type === 'single_choice' ? 'radio' : 'checkbox'} name={`answer-${q.attempt_question_id}`} checked={selected} disabled={lockSelection && q.question_type === 'multiple_choice' && selected} onChange={e => onChange({ ...answer, selected_option_ids: q.question_type === 'single_choice' ? [option.id] : e.target.checked ? [...answer.selected_option_ids, option.id] : answer.selected_option_ids.filter(id => id !== option.id) })} />
        <span>{option.text}</span>
      </label>
    })}
  </div>
  const fieldId = `practice-answer-${q.attempt_question_id}`
  if (q.question_type === 'text') return <><label htmlFor={fieldId}>Твой ответ</label><textarea id={fieldId} rows={4} maxLength={20000} value={answer.user_answer} onChange={e => onChange({ ...answer, user_answer: e.target.value })} /></>
  return <div className="practice-blanks">{q.blanks.map((blank, i) => <div key={i}>
    <label htmlFor={`${fieldId}-${i}`}>{blank.prompt}</label>
    {q.question_type === 'matching' ? <select id={`${fieldId}-${i}`} value={answer.blank_answers[i] ?? ''} disabled={lockSelection && !!answer.blank_answers[i]} onChange={e => onChange({ ...answer, blank_answers: answer.blank_answers.map((value, index) => index === i ? e.target.value : value) })}>
      <option value="">Выбери ответ</option>{blank.choices.map((choice, index) => <option key={index} value={choice}>{choice}</option>)}
    </select> : <input id={`${fieldId}-${i}`} maxLength={20000} value={answer.blank_answers[i] ?? ''} onChange={e => onChange({ ...answer, blank_answers: answer.blank_answers.map((value, index) => index === i ? e.target.value : value) })} />}
  </div>)}</div>
}
