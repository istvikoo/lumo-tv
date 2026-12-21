// One set of timings per file. No URLs or torrent credentials leave the renderer for diagnostics.
@interface LumoStats : NSView
@property NSDictionary *strings;
@property NSString *source, *output;
@property double started, firstFrame, stallStart, stalled, seekStart, lastSeek, nextRefresh;
@property NSInteger stalls, seeks;
@property BOOL buffering;
@property double speed, peers;
@property NSArray<NSArray<NSString *> *> *rows;
- (void)sample;
- (void)cachePaused:(BOOL)paused;
- (void)beginSeek;
- (void)restart;
@end

static double uptime(void) { return NSProcessInfo.processInfo.systemUptime; }

static double metric(const char *name) {
    NSString *value = mpvText(@(name));
    return value.length ? value.doubleValue : NAN;
}

static double forwardBytes(void) {
    mpv_node state;
    if (mpv_get_property(player, "demuxer-cache-state", MPV_FORMAT_NODE, &state) < 0) return NAN;
    double bytes = NAN;
    if (state.format == MPV_FORMAT_NODE_MAP) {
        mpv_node_list *map = state.u.list;
        for (int i = 0; i < map->num; ++i) {
            if (!strcmp(map->keys[i], "fw-bytes") && map->values[i].format == MPV_FORMAT_INT64)
                bytes = map->values[i].u.int64;
        }
    }
    mpv_free_node_contents(&state);
    return bytes;
}

static NSString *measure(double value, int precision, NSString *unit) {
    if (!isfinite(value) || value < 0) return @"—";
    return [NSString stringWithFormat:@"%.*f %@", precision, value, unit ?: @""];
}

@implementation LumoStats
- (instancetype)initWithFrame:(NSRect)frame {
    if (!(self = [super initWithFrame:frame])) return nil;
    self.hidden = YES;
    self.wantsLayer = YES;
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0.045 green:0.055 blue:0.08 alpha:0.93].CGColor;
    self.layer.cornerRadius = 16;
    self.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.15].CGColor;
    self.layer.borderWidth = 1;
    self.autoresizingMask = NSViewMinXMargin | NSViewMinYMargin;
    _speed = _peers = _lastSeek = -1;
    return self;
}
- (void)cachePaused:(BOOL)paused {
    _buffering = paused;
    if (!paused && _stallStart) {
        _stalled += uptime() - _stallStart;
        _stallStart = 0;
    }
    if (paused && revealed && !_seekStart && !_stallStart) {
        _stalls++;
        _stallStart = uptime();
    }
}
- (void)beginSeek {
    [self cachePaused:NO];
    _seekStart = uptime();
    _seeks++;
}
- (void)restart {
    if (_seekStart) {
        _lastSeek = uptime() - _seekStart;
        _seekStart = 0;
    }
}
- (void)sample {
    double now = uptime();
    if (self.hidden || now < _nextRefresh) return;
    _nextRefresh = now + 1;
    NSDictionary *s = _strings;
    NSString *codec = mpvText(@"video-format").uppercaseString;
    NSString *hw = mpvText(@"hwdec-current");
    NSString *decoder = [hw isEqual:@"no"] ? @"CPU" : hw.length ? hw : @"—";
    double videoRate = metric("video-bitrate");
    double audioRate = metric("audio-bitrate");
    double total = videoRate + (isfinite(audioRate) ? audioRate : 0);
    double dropped = metric("frame-drop-count") + metric("decoder-frame-drop-count");
    double duration = _stalled + (_stallStart ? now - _stallStart : 0);
    NSString *sec = s[@"seconds"];
    NSString *speed = s[@"speedUnit"];
    _rows = @[
        @[@"info", codec.length ? codec : @"—"],
        @[@"source", _source ?: @"—"],
        @[@"output", _output ?: @"—"],
        @[@"fps", measure(metric("container-fps"), 3, @"FPS")],
        @[@"decoder", decoder],
        @[@"drops", measure(dropped, 0, @"")],
        @[@"bitrate", measure(videoRate/1e6, 2, s[@"rateUnit"])],
        @[@"stream", measure(total/8/1048576, 2, speed)],
        @[@"read", measure(metric("cache-speed")/1048576, 2, speed)],
        @[@"buffer", measure(metric("demuxer-cache-duration"), 1, sec)],
        @[@"cache", measure(forwardBytes()/1048576, 1, s[@"mb"])],
        @[@"TorrServer", measure(_speed/1048576, 2, speed)],
        @[@"peers", measure(_peers, 0, @"")],
        @[@"first", measure(_firstFrame, 2, sec)],
        @[@"stalls", [NSString stringWithFormat:@"%ld  ·  %@", (long)_stalls, measure(duration, 2, sec)]],
        @[@"seeks", [NSString stringWithFormat:@"%ld  ·  %@", (long)_seeks, measure(_lastSeek, 2, sec)]]
    ];
    [self setNeedsDisplay:YES];
}
- (void)drawRect:(NSRect)rect {
    CGFloat y = NSHeight(self.bounds) - 36;
    NSInteger i = 0;
    for (NSArray *row in _rows) {
        if (i == 1 || i == 7 || i == 13) {
            [[NSColor colorWithWhite:1 alpha:0.13] setFill];
            NSRectFill(NSMakeRect(18,y+21,324,1));
            y -= 10;
        }
        NSString *name = _strings[row[0]] ?: row[0];
        [name drawAtPoint:NSMakePoint(18,y) withAttributes:@{
            NSFontAttributeName:[NSFont systemFontOfSize:i ? 13 : 16 weight:i ? NSFontWeightRegular : NSFontWeightSemibold],
            NSForegroundColorAttributeName:i ? [NSColor colorWithWhite:0.77 alpha:1] : NSColor.whiteColor
        }];
        NSDictionary *attrs = @{NSFontAttributeName:[NSFont monospacedDigitSystemFontOfSize:13 weight:NSFontWeightMedium],
                                NSForegroundColorAttributeName:i == 9 || !i ? accent() : NSColor.whiteColor};
        NSString *value = row[1];
        [value drawAtPoint:NSMakePoint(342-[value sizeWithAttributes:attrs].width,y) withAttributes:attrs];
        y -= 20;
        i++;
    }
}
- (void)mouseDown:(NSEvent *)event {}
@end
