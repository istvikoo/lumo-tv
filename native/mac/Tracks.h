// Track IDs belong to one file. Remember the language and studio instead.
static NSString *mpvText(NSString *key) {
    char *value = mpv_get_property_string(player, key.UTF8String);
    if (!value) return @"";
    NSString *result = [NSString stringWithUTF8String:value];
    mpv_free(value);
    return result ?: @"";
}

static NSArray<NSDictionary *> *tracksFor(BOOL subs) {
    NSMutableArray *tracks = [NSMutableArray array];
    NSInteger count = mpvText(@"track-list/count").integerValue;
    for (NSInteger i = 0; i < count; ++i) {
        NSString *prefix = [NSString stringWithFormat:@"track-list/%ld/", (long)i];
        NSString *(^field)(NSString *) = ^NSString *(NSString *name) {
            return mpvText([prefix stringByAppendingString:name]);
        };
        if (![field(@"type") isEqualToString:subs ? @"sub" : @"audio"]) continue;
        NSString *lang = field(@"lang").lowercaseString;
        if ([lang isEqualToString:@"ukr"]) lang = @"uk";
        if ([lang isEqualToString:@"eng"]) lang = @"en";
        if ([lang isEqualToString:@"rus"]) lang = @"ru";
        NSString *channels = field(@"demux-channels");
        if ([channels hasPrefix:@"unknown"]) {
            NSInteger n = [channels substringFromIndex:7].integerValue;
            channels = n > 0 ? [NSString stringWithFormat:@"%ld ch", (long)n] : @"";
            if (n == 2) channels = @"2.0";
            if (n == 1) channels = @"1.0";
        }
        if ([channels isEqualToString:@"stereo"]) channels = @"2.0";
        if ([channels isEqualToString:@"mono"]) channels = @"1.0";
        [tracks addObject:@{@"id":field(@"id"), @"lang":lang, @"name":field(@"title"),
                            @"codec":field(@"codec").uppercaseString, @"channels":channels}];
    }
    return tracks;
}

// mpv gives "hun", "hu" or "pt-BR". A region in the tag wins over the usual country of the language.
static NSString *trackFlag(NSString *lang) {
    if (!lang.length) return @"";
    static NSDictionary *countries;
    if (!countries) countries = @{
        @"uk":@"UA", @"en":@"GB", @"ru":@"RU", @"hu":@"HU", @"pl":@"PL", @"de":@"DE", @"fr":@"FR", @"es":@"ES",
        @"it":@"IT", @"pt":@"PT", @"cs":@"CZ", @"sk":@"SK", @"ro":@"RO", @"bg":@"BG", @"hr":@"HR", @"sr":@"RS",
        @"sl":@"SI", @"bs":@"BA", @"mk":@"MK", @"sq":@"AL", @"el":@"GR", @"tr":@"TR", @"nl":@"NL", @"da":@"DK",
        @"sv":@"SE", @"no":@"NO", @"nb":@"NO", @"nn":@"NO", @"fi":@"FI", @"is":@"IS", @"et":@"EE", @"lv":@"LV",
        @"lt":@"LT", @"be":@"BY", @"ka":@"GE", @"hy":@"AM", @"az":@"AZ", @"kk":@"KZ", @"uz":@"UZ", @"he":@"IL",
        @"ar":@"SA", @"fa":@"IR", @"hi":@"IN", @"ta":@"IN", @"te":@"IN", @"ml":@"IN", @"kn":@"IN", @"bn":@"BD",
        @"ja":@"JP", @"ko":@"KR", @"zh":@"CN", @"vi":@"VN", @"th":@"TH", @"id":@"ID", @"ms":@"MY", @"fil":@"PH"};
    NSDictionary *tag = [NSLocale componentsFromLocaleIdentifier:[NSLocale canonicalLanguageIdentifierFromString:lang]];
    NSString *country = tag[NSLocaleCountryCode];
    if (country.length != 2) country = countries[tag[NSLocaleLanguageCode] ?: @""];
    if (!country) return @"";
    // Two regional indicator letters make a flag.
    UTF32Char letters[2] = {0x1F1E6 + [country characterAtIndex:0] - 'A', 0x1F1E6 + [country characterAtIndex:1] - 'A'};
    return [[NSString alloc] initWithBytes:letters length:sizeof(letters) encoding:NSUTF32LittleEndianStringEncoding];
}

static NSString *trackKey(NSDictionary *config, BOOL subs) {
    NSInteger series = [config[@"series"] integerValue];
    return series ? [NSString stringWithFormat:subs ? @"Lumo.Subs.%ld" : @"Lumo.Audio.%ld", (long)series] : nil;
}

// Subtitles start switched off, so only a chosen track needs restoring.
static void restoreTrack(NSDictionary *config, BOOL subs) {
    NSString *key = trackKey(config, subs);
    if (!key) return;
    NSDictionary *saved = [NSUserDefaults.standardUserDefaults dictionaryForKey:key];
    if (!saved) return;
    const char *property = subs ? "sid" : "aid";
    NSArray *tracks = tracksFor(subs);
    NSDictionary *fallback = nil;
    NSInteger index = 0;
    for (NSDictionary *track in tracks) {
        if (![track[@"lang"] isEqual:saved[@"lang"]]) continue;
        if ([saved[@"name"] length] && [track[@"name"] isEqual:saved[@"name"]]) {
            mpv_set_property_string(player, property, [track[@"id"] UTF8String]);
            return;
        }
        if (index++ == [saved[@"index"] integerValue]) fallback = track;
    }
    if (fallback) mpv_set_property_string(player, property, [fallback[@"id"] UTF8String]);
}

// The look of subtitles is the same for every film. The delay belongs to one file.
static NSString *const SUB_STYLE = @"Lumo.SubStyle";
static NSArray<NSString *> *subStyle(void) { return @[@"sub-scale", @"sub-color", @"sub-back-color", @"sub-border-style"]; }
static void saveSubStyle(void) {
    NSMutableDictionary *style = [NSMutableDictionary dictionary];
    for (NSString *key in subStyle()) style[key] = mpvText(key);
    [NSUserDefaults.standardUserDefaults setObject:style forKey:SUB_STYLE];
}
static void restoreSubStyle(void) {
    NSDictionary *style = [NSUserDefaults.standardUserDefaults dictionaryForKey:SUB_STYLE];
    for (NSString *key in subStyle())
        if ([style[key] length]) mpv_set_property_string(player, key.UTF8String, [style[key] UTF8String]);
}

@interface LumoTrackList : NSView
@end
@implementation LumoTrackList
- (BOOL)isFlipped { return YES; }
@end

@interface LumoTracks : NSView
@property NSDictionary *config;
@property NSArray<NSDictionary *> *tracks;
@property BOOL subs;
@property NSScrollView *list;
@property NSLocale *locale;
- (instancetype)initWithHost:(NSView *)host config:(NSDictionary *)config subtitles:(BOOL)subs;
- (CGFloat)wanted;
- (void)refresh;
- (BOOL)place;
- (void)selectTrack:(NSButton *)button;
- (void)change:(NSButton *)sender;
- (NSButton *)button:(NSString *)text frame:(NSRect)frame action:(SEL)action tag:(NSInteger)tag;
@end

@implementation LumoTracks
- (NSButton *)button:(NSString *)text frame:(NSRect)frame action:(SEL)action tag:(NSInteger)tag {
    NSButton *button = [NSButton buttonWithTitle:text target:self action:action];
    button.frame = frame;
    button.tag = tag;
    button.bordered = NO;
    button.wantsLayer = YES;
    button.layer.cornerRadius = 8;
    button.layer.backgroundColor = [NSColor colorWithWhite:1 alpha:0.09].CGColor;
    button.font = [NSFont systemFontOfSize:14 weight:NSFontWeightMedium];
    button.contentTintColor = NSColor.whiteColor;
    button.refusesFirstResponder = YES;
    [self addSubview:button];
    return button;
}

- (void)setting:(NSString *)key y:(CGFloat)y value:(NSString *)value tag:(NSInteger)tag {
    NSTextField *name = [NSTextField labelWithString:_config[key] ?: key];
    name.frame = NSMakeRect(20,y+4,145,22);
    name.font = [NSFont systemFontOfSize:14 weight:NSFontWeightMedium];
    [self addSubview:name];
    if (tag < 3) {
        [self button:@"−" frame:NSMakeRect(182,y,34,30) action:@selector(change:) tag:-tag];
        [self button:@"+" frame:NSMakeRect(346,y,34,30) action:@selector(change:) tag:tag];
    }
    NSButton *v = [self button:value frame:tag < 3 ? NSMakeRect(222,y,118,30) : NSMakeRect(182,y,198,30)
                         action:@selector(change:) tag:tag < 3 ? tag+10 : tag];
    if (tag == 3 && [value isEqual:_config[@"yellow"]]) v.contentTintColor = accent();
}

- (void)change:(NSButton *)sender {
    NSInteger tag = sender.tag;
    NSString *delay = _subs ? @"sub-delay" : @"audio-delay";
    if (labs(tag) == 1 || tag == 11) {
        double seconds = tag == 11 ? 0 : mpvText(delay).doubleValue + tag * 0.1;
        mpv_set_property(player, delay.UTF8String, MPV_FORMAT_DOUBLE, &seconds);
    } else if (labs(tag) == 2 || tag == 12) {
        double size = tag == 12 ? 1 : MIN(3,MAX(0.5,mpvText(@"sub-scale").doubleValue + tag * 0.05));
        mpv_set_property(player, "sub-scale", MPV_FORMAT_DOUBLE, &size);
    } else if (tag == 3) {
        BOOL yellow = [mpvText(@"sub-color").uppercaseString hasSuffix:@"FFDC40"];
        mpv_set_property_string(player, "sub-color", yellow ? "#FFFFFF" : "#FFDC40");
    } else if (tag == 4) {
        BOOL on = [mpvText(@"sub-back-color").uppercaseString isEqual:@"#A6000000"];
        mpv_set_property_string(player, "sub-back-color", on ? "#00000000" : "#A6000000");
        mpv_set_property_string(player, "sub-border-style", on ? "outline-and-shadow" : "background-box");
    }
    if (labs(tag) != 1 && tag != 11) saveSubStyle();
    [self refresh];
}

- (void)selectTrack:(NSButton *)button {
    NSInteger row = button.tag;
    NSDictionary *track = row >= 0 ? _tracks[row] : nil;
    NSString *value = track ? track[@"id"] : @"no";
    if (mpv_set_property_string(player, _subs ? "sid" : "aid", value.UTF8String) < 0) return;
    NSString *key = trackKey(_config, _subs);
    if (!track) {
        if (key) [NSUserDefaults.standardUserDefaults removeObjectForKey:key];
    } else if (key) {
        NSInteger index = 0;
        for (NSInteger i = 0; i < row; i++)
            if ([_tracks[i][@"lang"] isEqual:track[@"lang"]]) index++;
        [NSUserDefaults.standardUserDefaults setObject:@{@"name":track[@"name"], @"lang":track[@"lang"], @"index":@(index)}
                                               forKey:key];
    }
    [self refresh];
}

- (void)refresh {
    CGFloat scroll = _list.contentView.bounds.origin.y;
    for (NSView *child in self.subviews.copy) [child removeFromSuperview];
    CGFloat height = NSHeight(self.bounds);
    NSTextField *heading = [NSTextField labelWithString:_config[_subs ? @"subs" : @"audio"] ?: @""];
    heading.font = [NSFont systemFontOfSize:18 weight:NSFontWeightSemibold];
    heading.frame = NSMakeRect(20,height-42,330,26);
    [self addSubview:heading];
    [self button:@"×" frame:NSMakeRect(350,height-44,30,30) action:@selector(close:) tag:0];

    CGFloat bottom = _subs ? 174 : 54;
    _list = [[NSScrollView alloc] initWithFrame:NSMakeRect(12,bottom,376,height-bottom-56)];
    _list.drawsBackground = NO;
    _list.hasVerticalScroller = YES;
    _list.autohidesScrollers = YES;
    LumoTrackList *rows = [[LumoTrackList alloc] initWithFrame:NSMakeRect(0,0,360,MAX(1,_tracks.count+_subs)*44)];
    _list.documentView = rows;
    [self addSubview:_list];
    NSString *active = mpvText(_subs ? @"sid" : @"aid");
    for (NSInteger i = _subs ? -1 : 0; i < (NSInteger)_tracks.count; i++) {
        NSDictionary *track = i < 0 ? nil : _tracks[i];
        NSString *lang = track[@"lang"];
        NSMutableArray *parts = [NSMutableArray array];
        if (lang.length && ![lang isEqual:@"und"]) {
            NSString *language = [_locale localizedStringForLanguageCode:lang] ?: lang;
            [parts addObject:language.capitalizedString];
        }
        for (NSString *key in @[@"name",@"codec",@"channels"])
            if ([track[key] length]) [parts addObject:track[key]];
        BOOL selected = track ? [track[@"id"] isEqual:active] : active.integerValue <= 0;
        if (track && !parts.count) [parts addObject:[@"#" stringByAppendingString:track[@"id"]]];
        NSString *text = track ? [parts componentsJoinedByString:@" · "] : (_config[@"off"] ?: @"—");
        NSString *flag = trackFlag(lang);
        if (flag.length) text = [NSString stringWithFormat:@"%@  %@", flag, text];
        NSButton *row = [self button:[NSString stringWithFormat:@"  %@   %@", selected ? @"✓" : @"  ", text]
                               frame:NSMakeRect(0, (i+_subs)*44,360,40) action:@selector(selectTrack:) tag:i];
        row.alignment = NSTextAlignmentLeft;
        row.lineBreakMode = NSLineBreakByTruncatingTail;
        row.toolTip = text;
        row.layer.backgroundColor = [NSColor colorWithWhite:1 alpha:selected ? 0.1 : 0.025].CGColor;
        if (selected) row.contentTintColor = accent();
        [rows addSubview:row];
    }
    if (!_tracks.count && !_subs) {
        NSTextField *empty = [NSTextField labelWithString:_config[@"empty"] ?: @""];
        empty.frame = NSMakeRect(8,10,330,20);
        [rows addSubview:empty];
    }
    [_list.contentView scrollToPoint:NSMakePoint(0,scroll)];
    double delay = mpvText(_subs ? @"sub-delay" : @"audio-delay").doubleValue;
    [self setting:@"delay" y:14 value:[NSString stringWithFormat:@"%+ld %@",lround(delay*1000),_config[@"ms"]] tag:1];
    if (_subs) {
        [self setting:@"size" y:134 value:[NSString stringWithFormat:@"%.0f %%",mpvText(@"sub-scale").doubleValue*100] tag:2];
        BOOL yellow = [mpvText(@"sub-color").uppercaseString hasSuffix:@"FFDC40"];
        [self setting:@"color" y:94 value:_config[yellow ? @"yellow" : @"white"] ?: @"" tag:3];
        BOOL on = [mpvText(@"sub-back-color").uppercaseString isEqual:@"#A6000000"];
        [self setting:@"background" y:54 value:on ? @"65 %" : @"0 %" tag:4];
    }
    [window makeFirstResponder:video];
}

- (instancetype)initWithHost:(NSView *)host config:(NSDictionary *)config subtitles:(BOOL)subs {
    if (!(self = [super initWithFrame:NSZeroRect])) return nil;
    _subs = subs;
    _tracks = tracksFor(subs);
    _config = config;
    _locale = [NSLocale localeWithLocaleIdentifier:config[@"locale"] ?: @"uk-UA"];
    self.autoresizingMask = NSViewMinXMargin | NSViewMinYMargin;
    self.wantsLayer = YES;
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0.065 green:0.075 blue:0.10 alpha:0.96].CGColor;
    self.layer.cornerRadius = 18;
    self.layer.borderWidth = 1;
    self.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.13].CGColor;
    [host addSubview:self];
    [self place];
    [self refresh];
    return self;
}
- (CGFloat)wanted { return (_subs ? 230 : 110)+44*MAX(1,_tracks.count+_subs); }
// YES = the height changed and the rows need a new layout.
- (BOOL)place {
    NSSize host = self.superview.bounds.size;
    CGFloat height = MIN(host.height-150, self.wanted);
    BOOL changed = height != NSHeight(self.bounds);
    self.frame = NSMakeRect(host.width-426,MAX(108,host.height-height-92),400,height);
    return changed;
}
- (void)resizeWithOldSuperviewSize:(NSSize)oldSize {
    if ([self place]) [self refresh];
}
- (void)close:(id)sender { [self removeFromSuperview]; }
- (void)mouseDown:(NSEvent *)event {}
- (void)scrollWheel:(NSEvent *)event {}
@end
