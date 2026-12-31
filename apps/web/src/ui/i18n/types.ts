export interface Messages {
  nav: {
    primary: string
    newPuzzle: string
    network: string
    cuts: string
    about: string
    github: string
    menu: string
    close: string
  }
  fullscreen: {
    enter: string
    exit: string
    embeddedSafari: string
  }
  language: {
    button: string
    title: string
    close: string
  }
  theme: {
    group: string
    system: string
    light: string
    dark: string
  }
  network: {
    title: string
    lede: string
  }
  cuts: {
    title: string
    lede: string
    pieces: string
    piecesHint: string
    gridOpacity: string
    cutsOpacity: string
    drawHint: string
    position: string
    piece: string
    empty: string
    undo: string
    clear: string
    save: string
    load: string
    loadError: string
  }
  about: {
    title: string
    lede: string
    version: string
    versionWeb: string
    versionServer: string
    versionServerLoading: string
    commitShow: string
    commitHide: string
    telegramDebug: string
    telegramUrlParams: string
    telegramUrlParamsEmpty: string
    relayTitle: string
    relayTransport: string
    relayStatus: string
    relayLatency: string
    relayLatencyNone: string
    relayWebTransportUrl: string
    relayWebSocketUrl: string
    relayAutoPing: string
    relaySendPing: string
    relayReconnect: string
    relayLog: string
    relayLogEmpty: string
    relayStatusConnecting: string
    relayStatusConnected: string
    relayStatusDisconnected: string
    relayStatusFailed: string
    relayTransportNone: string
    optionsTitle: string
    optionsWebTransport: string
    optionsWebSocket: string
    licenseTitle: string
    licenseProject: string
    licenseMit: string
    licenseSound: string
    licenseSonniss: string
    licenseFinish: string
    licenseUnlicense: string
  }
  puzzles: {
    title: string
    intro: string
    lede: string
    imageUrl: string
    imagePreview: string
    gallery: string
    galleryImage: (index: number) => string
    pieces: string
    piecesSlider: string
    nextPieces: (count: number) => string
    imageSize: string
    unavailable: string
    loading: string
    arrangement: string
    pieceCount: (count: number) => string
    seed: string
    rotate: string
    rotateHint: string
    start: string
    starting: string
    createFailed: string
    imageError: string
  }
  player: {
    name: string
    hint: string
    you: string
    host: string
    fallback: string
  }
  play: {
    unknownTitle: string
    unknownLede: string
    joinTitle: string
    joinLede: string
    join: string
    shareTitle: string
    shareLede: string
    shareClose: string
    sessionTitle: string
    sourcePeer: string
    sourceServer: string
    sourceLocal: string
    sourceWaiting: string
    players: string
    persistence: string
    waitingOthers: string
    invite: string
    inviteTelegram: string
    copied: string
    copyInvite: string
    copyInviteTelegram: string
    play: string
    channel: string
    channelStatus: string
    joined: string
    failed: string
    expired: string
    expiredLede: string
    joining: string
    image: string
    pieces: string
    seed: string
    rotation: string
    rotationOn: string
    rotationOff: string
    rotationHint: string
    asking: string
    playArea: string
    imageError: string
    hiddenPiecesReveal: (count: number) => string
    back: string
    rosterLabel: (count: number) => string
    connectionsCaption: string
    connections: (count: number) => string
    settings: string
    sendTelemetry: string
    soundMute: string
    soundUnmute: string
    background: string
    backgroundTitle: string
    backgroundNeural: string
    backgroundAdaptive: string
    backgroundAdaptiveLoading: string
    backgroundAdaptiveFailed: string
    backgroundSolid: string
    backgroundSuggested: string
    backgroundCustom: string
    backgroundAnalyzing: string
    backgroundAnalysisFailed: string
    backgroundClose: string
    untangle: string
    untangleVoteTitle: string
    untangleVoteBanner: string
    untangleVoteClose: string
    untangleVoteLede: (name: string, percent: number) => string
    untangleVoteTally: (
      yes: number,
      no: number,
      needed: number,
      eligible: number,
    ) => string
    untangleCountdown: (seconds: number) => string
    untangleResultApproved: string
    untangleResultDeclined: string
    untangleResultTimeout: string
    untangleResultVetoYes: string
    untangleResultVetoNo: string
    untangleYes: string
    untangleNo: string
    untanglePending: string
    untangleVetoHint: string
    untangleVetoYes: string
    untangleVetoNo: string
    untangleVoteSettings: string
    untangleApproval: string
    untangleTimeout: string
    untangleSaveSettings: string
    heldBy: (name: string) => string
    voteToRelease: string
    releaseHoldHeldBy: (name: string) => string
    releaseHoldSelf: string
    releaseHoldVoteBanner: string
    releaseHoldVoteTitle: string
    releaseHoldVoteLede: (
      initiator: string,
      holder: string,
      percent: number,
    ) => string
    releaseHoldVetoHint: string
    releaseHoldVetoYes: string
    releaseHoldVetoNo: string
    releaseHoldResultApproved: string
    releaseHoldResultDeclined: string
    releaseHoldResultTimeout: string
    releaseHoldResultVetoYes: string
    releaseHoldResultVetoNo: string
    fixEdge: string
    fixEdgeVoteBanner: string
    fixEdgeVoteTitle: string
    fixEdgeVoteLede: (name: string, percent: number) => string
    fixEdgeResultApproved: string
    fixEdgeResultDeclined: string
    fixEdgeResultTimeout: string
    fixEdgeResultVetoYes: string
    fixEdgeResultVetoNo: string
    fixEdgeVetoHint: string
    fixEdgeVetoYes: string
    fixEdgeVetoNo: string
    piece: (row: number, col: number) => string
    pointer: (name: string) => string
    handoverRight: string
    handoverLeft: string
    gamepad: string
    win: string
    linkStall: (seconds: number) => string
    serverOffline: (seconds: number) => string
    gamepadHelpCue: string
    gamepadHelpTitle: string
    gamepadHelpClose: string
    gamepadHelp: {
      leftStick: string
      rightStick: string
      l1: string
      r1: string
      l2: string
      r2: string
      dpad: string
      triangle: string
      cross: string
      circle: string
      square: string
    }
  }
  errors: {
    appKeyMissing: string
    connection: string
    channelJoin: string
  }
}
