import type { Messages } from './types.ts'

export function ruPlural(
  count: number,
  one: string,
  few: string,
  many: string,
): string {
  const n = Math.abs(count)
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

export const ruPlay: Messages['play'] = {
  unknownTitle: 'Неизвестная сессия',
  unknownLede: 'Эта ссылка-приглашение не ведёт к сессии пазла.',
  joinTitle: 'Присоединиться к пазлу',
  joinLede:
    'Выберите имя, которое увидят другие игроки, прежде чем войти в эту сессию.',
  join: 'Войти',
  shareTitle: 'Пригласить игроков',
  shareLede:
    'Поделитесь ссылкой для браузера или приглашением в Telegram Mini App.',
  shareClose: 'Закрыть',
  sessionTitle: 'Сессия пазла',
  sourcePeer:
    'Настройки пришли от подключённого игрока и сохранены в этом браузере.',
  sourceServer:
    'Настройки получены с игрового сервера и сохранены в этом браузере.',
  sourceLocal: 'Настройки закэшированы в этом браузере с прошлого визита.',
  sourceWaiting: 'Подключение к игре на сервере…',
  players: 'Игроки',
  persistence:
    'Сервер хранит живую доску. Этот браузер также кэширует настройки локально на 24 часа бездействия.',
  waitingOthers: 'Ожидание других игроков.',
  invite: 'Ссылка-приглашение',
  inviteTelegram: 'Приглашение Telegram Mini App',
  copied: 'Скопировано',
  copyInvite: 'Копировать приглашение',
  copyInviteTelegram: 'Копировать приглашение Telegram',
  play: 'Играть',
  channel: 'Канал',
  channelStatus: 'Состояние канала',
  joined: 'Подключено',
  failed: 'Ошибка',
  expired: 'Истекла',
  expiredLede:
    'Этой игры больше нет на сервере. Создайте новый пазл на главной странице.',
  joining: 'Подключение…',
  image: 'Изображение',
  pieces: 'Детали',
  seed: 'Зерно',
  rotation: 'Поворот',
  rotationOn: 'Вкл.',
  rotationOff: 'Выкл.',
  rotationHint:
    'Поверните деталь клавишей R, колёсиком мыши или правым щелчком, на сенсорном экране — касанием.',
  asking: 'Загрузка настроек с игрового сервера…',
  playArea: 'Игровое поле',
  imageError: 'Не удалось загрузить изображение пазла.',
  hiddenPiecesReveal: (count) =>
    `Показать ${count} ${ruPlural(count, 'скрытую деталь', 'скрытые детали', 'скрытых деталей')}`,
  back: 'Назад',
  rosterLabel: (count) =>
    `${count} ${ruPlural(count, 'игрок', 'игрока', 'игроков')}`,
  connectionsCaption: 'Соединения',
  connections: (count) =>
    `${count} ${ruPlural(count, 'соединение', 'соединения', 'соединений')}`,
  settings: 'Настройки',
  sendTelemetry: 'Отправлять телеметрию',
  soundMute: 'Выключить звук',
  soundUnmute: 'Включить звук',
  background: 'Фон',
  backgroundTitle: 'Фон стола',
  backgroundNeural: 'Нейронный',
  backgroundAdaptive: 'Адаптивный',
  backgroundAdaptiveLoading: 'Читаем края деталей…',
  backgroundAdaptiveFailed: 'Не удалось собрать адаптивный фон.',
  backgroundSolid: 'Сплошной цвет',
  backgroundSuggested: 'Предложенный',
  backgroundCustom: 'Свой',
  backgroundAnalyzing: 'Читаем изображение…',
  backgroundAnalysisFailed: 'Не удалось прочитать изображение.',
  backgroundClose: 'Закрыть',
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
  piece: (row, col) => `Деталь ${row}-${col}`,
  pointer: (name) => `Указатель игрока ${name}`,
  handoverRight: 'Деталь переходит к правому большому пальцу',
  handoverLeft: 'Деталь переходит к левому большому пальцу',
  gamepad: 'Геймпад подключён',
  win: 'Победа!',
  linkStall: (seconds) =>
    `Проблема с подключением к серверу, вы в офлайн-режиме (${seconds} с)`,
  serverOffline: (seconds) => `Сервер офлайн (${seconds} с)`,
  gamepadHelpCue: 'Справка',
  gamepadHelpTitle: 'Геймпад',
  gamepadHelpClose: 'Закрыть справку',
  gamepadHelp: {
    leftStick: 'Двигать указатель или выбранную деталь',
    rightStick: 'Панорамировать стол или смотреть, держа деталь',
    l1: 'Взять подсвеченную деталь или положить её',
    r1: 'Удерживать для половинной скорости стиков',
    l2: 'Приблизить',
    r2: 'Отдалить',
    dpad: 'Перевести подсветку на соседнюю деталь',
    triangle: 'Показать или скрыть эту справку',
    cross: 'Подтвердить выбранный пункт меню',
    circle: 'Повернуть деталь по часовой стрелке',
    square: 'Повернуть деталь против часовой стрелки',
  },
}
