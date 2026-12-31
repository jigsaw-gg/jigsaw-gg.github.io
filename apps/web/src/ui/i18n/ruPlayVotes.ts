import type { Messages } from './types.ts'

type RuPlayVotes = Pick<
  Messages['play'],
  | 'untangle'
  | 'untangleVoteTitle'
  | 'untangleVoteBanner'
  | 'untangleVoteClose'
  | 'untangleVoteLede'
  | 'untangleVoteTally'
  | 'untangleCountdown'
  | 'untangleResultApproved'
  | 'untangleResultDeclined'
  | 'untangleResultTimeout'
  | 'untangleResultVetoYes'
  | 'untangleResultVetoNo'
  | 'untangleYes'
  | 'untangleNo'
  | 'untanglePending'
  | 'untangleVetoHint'
  | 'untangleVetoYes'
  | 'untangleVetoNo'
  | 'untangleVoteSettings'
  | 'untangleApproval'
  | 'untangleTimeout'
  | 'untangleSaveSettings'
  | 'heldBy'
  | 'voteToRelease'
  | 'releaseHoldHeldBy'
  | 'releaseHoldSelf'
  | 'releaseHoldVoteBanner'
  | 'releaseHoldVoteTitle'
  | 'releaseHoldVoteLede'
  | 'releaseHoldVetoHint'
  | 'releaseHoldVetoYes'
  | 'releaseHoldVetoNo'
  | 'releaseHoldResultApproved'
  | 'releaseHoldResultDeclined'
  | 'releaseHoldResultTimeout'
  | 'releaseHoldResultVetoYes'
  | 'releaseHoldResultVetoNo'
  | 'fixEdge'
  | 'fixEdgeVoteBanner'
  | 'fixEdgeVoteTitle'
  | 'fixEdgeVoteLede'
  | 'fixEdgeResultApproved'
  | 'fixEdgeResultDeclined'
  | 'fixEdgeResultTimeout'
  | 'fixEdgeResultVetoYes'
  | 'fixEdgeResultVetoNo'
  | 'fixEdgeVetoHint'
  | 'fixEdgeVetoYes'
  | 'fixEdgeVetoNo'
>

export const ruPlayVotes: RuPlayVotes = {
  untangle: 'Распутать',
  untangleVoteTitle: 'Распутать стол?',
  untangleVoteBanner: 'Голосуйте за распутывание',
  untangleVoteClose: 'Закрыть',
  untangleVoteLede: (name, percent) =>
    `${name} предлагает распутать детали. Нужно ${percent}% голосов «за».`,
  untangleVoteTally: (yes, no, needed, eligible) =>
    `${yes} за, ${no} против · нужно ${needed} из ${eligible}`,
  untangleCountdown: (seconds) => {
    const minutes = Math.floor(seconds / 60)
    const rest = String(seconds % 60).padStart(2, '0')
    return `Осталось: ${minutes}:${rest}`
  },
  untangleResultApproved: 'Распутывание одобрено',
  untangleResultDeclined: 'Распутывание отклонено',
  untangleResultTimeout: 'Время голосования истекло',
  untangleResultVetoYes: 'Создатель одобрил распутывание',
  untangleResultVetoNo: 'Создатель оставил стол как есть',
  untangleYes: 'За',
  untangleNo: 'Против',
  untanglePending: 'Ещё не голосовал',
  untangleVetoHint: 'Создатель сессии может перекрыть результат голосования.',
  untangleVetoYes: 'Вето: распутать',
  untangleVetoNo: 'Вето: оставить',
  untangleVoteSettings: 'Голосование за распутывание',
  untangleApproval: 'Нужно голосов «за» (%)',
  untangleTimeout: 'Время голосования (секунды)',
  untangleSaveSettings: 'Сохранить правила',
  heldBy: (name) => `${name} держит`,
  voteToRelease: 'Голосовать за освобождение детали',
  releaseHoldHeldBy: (name) => `${name} держит эту деталь уже 30 секунд.`,
  releaseHoldSelf: 'Держатель не может голосовать за освобождение этой детали.',
  releaseHoldVoteBanner: 'Голосуйте за освобождение детали',
  releaseHoldVoteTitle: 'Освободить эту деталь?',
  releaseHoldVoteLede: (initiator, holder, percent) =>
    `${initiator} предлагает отпустить деталь, которую держит ${holder}. Нужно ${percent}% голосов «за».`,
  releaseHoldVetoHint:
    'Создатель сессии может перекрыть результат этого голосования.',
  releaseHoldVetoYes: 'Вето: отпустить',
  releaseHoldVetoNo: 'Вето: оставить',
  releaseHoldResultApproved: 'Деталь отпущена',
  releaseHoldResultDeclined: 'Деталь остаётся у держателя',
  releaseHoldResultTimeout: 'Время голосования истекло',
  releaseHoldResultVetoYes: 'Создатель отпустил деталь',
  releaseHoldResultVetoNo: 'Создатель оставил деталь у держателя',
  fixEdge: 'Закрепить край',
  fixEdgeVoteBanner: 'Голосуйте за закрепление края',
  fixEdgeVoteTitle: 'Закрепить край пазла?',
  fixEdgeVoteLede: (name, percent) =>
    `${name} предлагает закрепить собранный край в центре стола. Нужно ${percent}% голосов «за».`,
  fixEdgeResultApproved: 'Край закреплён в центре',
  fixEdgeResultDeclined: 'Закрепление края отклонено',
  fixEdgeResultTimeout: 'Время голосования истекло',
  fixEdgeResultVetoYes: 'Создатель закрепил край',
  fixEdgeResultVetoNo: 'Создатель оставил край подвижным',
  fixEdgeVetoHint: 'Создатель сессии может перекрыть результат голосования.',
  fixEdgeVetoYes: 'Вето: закрепить',
  fixEdgeVetoNo: 'Вето: оставить',
}
