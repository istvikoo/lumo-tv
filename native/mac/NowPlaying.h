// Media keys, headphones and Now Playing in Control Center.
static NSArray<NSArray *> *remoteTargets;      // {command, target}, to remove only our own
static NSDictionary *shownInfo;                // the last published info, without the position
static double shownPosition, shownAt, shownRate;

enum { REMOTE_PLAY, REMOTE_PAUSE, REMOTE_TOGGLE, REMOTE_NEXT, REMOTE_PREVIOUS, REMOTE_SKIP, REMOTE_SEEK,
       REMOTE_AUDIO, REMOTE_SUBS, REMOTE_STYLE, REMOTE_RATE, REMOTE_VOLUME }; // from REMOTE_AUDIO on: only for tests

static void remote(int command, double value) {
    if (!player || !revealed || stopped) return;
    int paused = 0;
    mpv_get_property(player, "pause", MPV_FORMAT_FLAG, &paused);
    if (holding) paused = 0; // waiting for data is not a pause
    switch (command) {
        case REMOTE_PLAY: if (paused) [controls toggle:nil]; break;
        case REMOTE_PAUSE: if (!paused) [controls toggle:nil]; break;
        case REMOTE_TOGGLE: [controls toggle:nil]; break;
        // Chapters, or episodes in a file without them.
        case REMOTE_NEXT: chapters.count ? [controls chapterForward:nil] : [controls next:nil]; break;
        case REMOTE_PREVIOUS: chapters.count ? [controls chapterBack:nil] : [controls previous:nil]; break;
        case REMOTE_SKIP: [controls skip:value]; break;
        case REMOTE_SEEK: [controls seekTo:value]; break;
        case REMOTE_AUDIO: mpv_set_property_string(player, "aid", @((int)value).stringValue.UTF8String); break;
        case REMOTE_SUBS: case REMOTE_STYLE: case REMOTE_RATE: {
            // The buttons of the panels.
            NSButton *button = [NSButton buttonWithTitle:@"" target:nil action:nil];
            button.tag = value;
            if (command == REMOTE_RATE) { [controls chooseRate:button]; break; }
            [controls showTracks:YES];
            if (command == REMOTE_SUBS) [controls.panel selectTrack:button];
            else [controls.panel change:button];
            [controls.panel removeFromSuperview];
            break;
        }
        case REMOTE_VOLUME: [controls adjustVolume:value]; break;
    }
}

static void handle(MPRemoteCommand *command, int action) {
    id target = [command addTargetWithHandler:^MPRemoteCommandHandlerStatus(MPRemoteCommandEvent *event) {
        double value = 0;
        if (action == REMOTE_SEEK) value = ((MPChangePlaybackPositionCommandEvent *)event).positionTime;
        if (action == REMOTE_SKIP) {
            value = ((MPSkipIntervalCommandEvent *)event).interval;
            if (event.command == MPRemoteCommandCenter.sharedCommandCenter.skipBackwardCommand) value = -value;
        }
        dispatch_async(dispatch_get_main_queue(), ^{ remote(action, value); });
        return MPRemoteCommandHandlerStatusSuccess;
    }];
    command.enabled = YES;
    remoteTargets = [remoteTargets ?: @[] arrayByAddingObject:@[command, target]];
}

static void beginNowPlaying(void) {
    MPRemoteCommandCenter *center = MPRemoteCommandCenter.sharedCommandCenter;
    center.skipForwardCommand.preferredIntervals = center.skipBackwardCommand.preferredIntervals = @[@10];
    handle(center.playCommand, REMOTE_PLAY);
    handle(center.pauseCommand, REMOTE_PAUSE);
    handle(center.togglePlayPauseCommand, REMOTE_TOGGLE);
    handle(center.nextTrackCommand, REMOTE_NEXT);
    handle(center.previousTrackCommand, REMOTE_PREVIOUS);
    handle(center.skipForwardCommand, REMOTE_SKIP);
    handle(center.skipBackwardCommand, REMOTE_SKIP);
    handle(center.changePlaybackPositionCommand, REMOTE_SEEK);
}

static void endNowPlaying(void) {
    if (!remoteTargets) return;
    for (NSArray *pair in remoteTargets) {
        [pair[0] removeTarget:pair[1]];
        [pair[0] setEnabled:NO];
    }
    remoteTargets = nil;
    shownInfo = nil;
    MPNowPlayingInfoCenter.defaultCenter.nowPlayingInfo = nil;
    MPNowPlayingInfoCenter.defaultCenter.playbackState = MPNowPlayingPlaybackStateStopped;
}

// Called on every poll. The system counts the time itself, so publish only what it cannot know.
static void updateNowPlaying(void) {
    if (!remoteTargets) beginNowPlaying();
    MPRemoteCommandCenter *center = MPRemoteCommandCenter.sharedCommandCenter;
    BOOL next = chapters.count ? chapterAfter(controls.position) >= 0 : hasNext();
    BOOL back = chapters.count ? chapterBefore(controls.position) >= 0 : hasPrevious();
    if (center.nextTrackCommand.enabled != next) center.nextTrackCommand.enabled = next;
    if (center.previousTrackCommand.enabled != back) center.previousTrackCommand.enabled = back;

    double rate = controls.paused || waitKind() ? 0 : controls.playbackRate;
    NSString *subtitle = controls.config[@"subtitle"];
    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    info[MPMediaItemPropertyTitle] = subtitle.length ? subtitle : controls.config[@"heading"] ?: controls.title;
    if (subtitle.length) info[MPMediaItemPropertyArtist] = controls.config[@"heading"];
    info[MPMediaItemPropertyPlaybackDuration] = @(controls.duration);
    info[MPNowPlayingInfoPropertyMediaType] = @(MPNowPlayingInfoMediaTypeVideo);
    info[MPNowPlayingInfoPropertyPlaybackRate] = @(rate);
    info[@"paused"] = @(controls.paused); // a wait and a pause have the same rate
    double expected = shownPosition + (uptime() - shownAt) * shownRate;
    if ([info isEqual:shownInfo] && fabs(expected - controls.position) < 1.5) return;
    shownInfo = info.copy;
    shownPosition = controls.position;
    shownAt = uptime();
    shownRate = rate;
    [info removeObjectForKey:@"paused"];
    info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = @(controls.position);
    MPNowPlayingInfoCenter.defaultCenter.nowPlayingInfo = info;
    MPNowPlayingInfoCenter.defaultCenter.playbackState =
        controls.paused ? MPNowPlayingPlaybackStatePaused : MPNowPlayingPlaybackStatePlaying;
}
