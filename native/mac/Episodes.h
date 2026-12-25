// Episodes, chapters and the next-episode card. The rules follow the Android player:
// Chapters.java, LumoPlayerActivity.offerDuringCredits and offerSkip.
static NSDictionary *episodes;                 // EpisodeMenu of src/core/playback/types.ts
static NSArray<NSDictionary *> *chapters;      // {start, title, named, credits, intro}, at least two or none
static NSString *chosen;                       // label of the episode to open after this session
static BOOL menuOpened, creditsDismissed, skipOffered;

static NSString *fill(NSString *template, NSArray *values) {
    NSString *text = template ?: @"";
    for (NSUInteger i = 0; i < values.count; i++)
        text = [text stringByReplacingOccurrencesOfString:[NSString stringWithFormat:@"{%lu}", (unsigned long)i]
                                               withString:[values[i] description]];
    return text;
}

static BOOL matches(NSString *pattern, NSString *text) {
    NSRegularExpression *regex = [NSRegularExpression regularExpressionWithPattern:[NSString stringWithFormat:@"^(?:%@)$", pattern]
        options:NSRegularExpressionCaseInsensitive error:nil];
    return [regex firstMatchInString:text options:0 range:NSMakeRange(0, text.length)] != nil;
}

// The whole name: "The End of the World" is not the credits.
static NSString *const CREDITS = @"(the )?end|((end(ing)?|closing) )?(credits?|titles|theme)|ending|closing|outro|ed ?\\d*"
    "|((фінальні|кінцеві|финальные|конечные) )?титр[иы]|[еэ]ндинг|stáblista";
static NSString *const INTRO = @"(the )?(opening|intro)( (credits?|titles?|theme|sequence|song))?|(main|opening) titles?|title sequence|op ?\\d*"
    "|заставка|інтро|интро|оп[еэ]н[іи]нг|(вступні|початкові|вступительные|начальные) титр[иы]|főcím";
// "Chapter 05", "5" and "00:12:30.500" say nothing.
static NSString *const NUMBER = @"(chapter|chap|розділ|глава|fejezet)?[ ._#-]*\\d*|\\d+:\\d+[\\d:.,]*";

static void readChapters(NSDictionary *config) {
    NSMutableArray<NSDictionary *> *found = [NSMutableArray array];
    NSInteger count = mpvText(@"chapter-list/count").integerValue;
    for (NSInteger i = 0; i < count; i++) {
        NSString *prefix = [NSString stringWithFormat:@"chapter-list/%ld/", (long)i];
        double start = mpvText([prefix stringByAppendingString:@"time"]).doubleValue;
        if (found.count && start <= [found.lastObject[@"start"] doubleValue]) continue;
        NSString *name = [mpvText([prefix stringByAppendingString:@"title"])
            stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        [found addObject:@{@"start":@(start), @"credits":@(matches(CREDITS, name)), @"intro":@(matches(INTRO, name)),
            @"title":matches(NUMBER, name) ? fill(config[@"chapter"], @[@(found.count + 1)]) : name}];
    }
    // One chapter is the whole film.
    chapters = found.count < 2 ? @[] : found;
}

static NSInteger chapterAt(double seconds) {
    NSInteger index = -1;
    while (index + 1 < (NSInteger)chapters.count && [chapters[index + 1][@"start"] doubleValue] <= seconds) index++;
    return index;
}
// The chapter to jump to, -1 = this is the last one. A jump may land up to 3 s before its chapter.
static NSInteger chapterAfter(double seconds) {
    NSInteger next = chapterAt(seconds + 3) + 1;
    return next < (NSInteger)chapters.count ? next : -1;
}
// The start of this chapter, or the previous one if this has just begun. -1 = none.
static NSInteger chapterBefore(double seconds) {
    NSInteger index = chapterAt(seconds);
    return index > 0 && seconds - [chapters[index][@"start"] doubleValue] < 5 ? index - 1 : index;
}
// Where the opening playing at this moment ends, -1 = no opening. A long one is a part of the story.
static double introEnd(double seconds) {
    NSInteger index = chapterAt(seconds);
    if (index < 0 || index + 1 >= (NSInteger)chapters.count || ![chapters[index][@"intro"] boolValue]) return -1;
    double start = [chapters[index][@"start"] doubleValue], end = [chapters[index + 1][@"start"] doubleValue];
    return end - start <= 180 ? end : -1;
}
// Where the credits start: the chapter, or a guess. A chapter far from the end is something else.
static double creditsAt(double duration) {
    double chapter = -1;
    for (NSDictionary *item in chapters) if ([item[@"credits"] boolValue]) chapter = [item[@"start"] doubleValue];
    double start = chapter > 0 && chapter >= duration - 300 ? MIN(chapter, duration - 10) : duration - 75;
    return MAX(duration / 2, start);
}

static NSInteger episodeIndex(void) { return [episodes[@"index"] integerValue]; }
static BOOL hasNext(void) {
    return [episodes[@"autoNext"] boolValue] && episodeIndex() + 1 < (NSInteger)[episodes[@"labels"] count];
}
static BOOL hasPrevious(void) { return [episodes[@"previous"] boolValue] && episodeIndex() > 0; }
static NSArray<NSNumber *> *seasonList(void) {
    return [NSOrderedSet orderedSetWithArray:episodes[@"seasons"] ?: @[]].array;
}
// The number after E in "S01E02". Other names stay as they are.
static NSString *episodeNumber(NSString *text) {
    NSRange mark = [text rangeOfString:@"^S\\d+E" options:NSRegularExpressionSearch];
    return mark.location == NSNotFound ? nil : @([text substringFromIndex:NSMaxRange(mark)].integerValue).stringValue;
}

// Close the player and let Lumo open this episode. Fullscreen stays for it.
static void openEpisode(NSInteger index) {
    chosen = episodes[@"labels"][index];
    stopped = YES;
}

// The track panel with other rows.
@interface LumoList : LumoTracks
- (NSButton *)row:(NSInteger)i text:(NSString *)text selected:(BOOL)selected tag:(NSInteger)tag;
- (void)heading:(NSString *)text rows:(NSInteger)count;
- (void)showRow:(NSInteger)row scroll:(CGFloat)scroll;
@end
@implementation LumoList
- (void)heading:(NSString *)text rows:(NSInteger)count {
    for (NSView *child in self.subviews.copy) [child removeFromSuperview];
    CGFloat height = NSHeight(self.bounds);
    NSTextField *heading = [NSTextField labelWithString:text];
    heading.font = [NSFont systemFontOfSize:18 weight:NSFontWeightSemibold];
    heading.lineBreakMode = NSLineBreakByTruncatingTail;
    heading.frame = NSMakeRect(20,height-42,240,26);
    [self addSubview:heading];
    [self button:@"×" frame:NSMakeRect(350,height-44,30,30) action:@selector(close:) tag:0].accessibilityLabel = self.config[@"cancel"];
    self.list = [[NSScrollView alloc] initWithFrame:NSMakeRect(12,12,376,height-68)];
    self.list.drawsBackground = NO;
    self.list.hasVerticalScroller = YES;
    self.list.autohidesScrollers = YES;
    self.list.documentView = [[LumoTrackList alloc] initWithFrame:NSMakeRect(0,0,360,MAX(1,count)*44)];
    [self addSubview:self.list];
}
- (NSButton *)row:(NSInteger)i text:(NSString *)text selected:(BOOL)selected tag:(NSInteger)tag {
    NSButton *row = [self button:text frame:NSMakeRect(0,i*44,360,40) action:@selector(pick:) tag:tag];
    row.alignment = NSTextAlignmentLeft;
    row.lineBreakMode = NSLineBreakByTruncatingTail;
    row.toolTip = text;
    row.layer.backgroundColor = [NSColor colorWithWhite:1 alpha:selected ? 0.1 : 0.025].CGColor;
    if (selected) row.contentTintColor = accent();
    [self.list.documentView addSubview:row];
    return row;
}
- (void)pick:(NSButton *)sender {}
// The first time the current row is in the middle, later the list stays where it was.
- (void)showRow:(NSInteger)row scroll:(CGFloat)scroll {
    CGFloat visible = NSHeight(self.list.contentView.bounds);
    if (scroll < 0) scroll = row * 44 - visible / 2 + 20;
    scroll = MIN(scroll, NSHeight(self.list.documentView.frame) - visible);
    [self.list.contentView scrollToPoint:NSMakePoint(0, MAX(0, scroll))];
    [window makeFirstResponder:video];
}
@end

@interface LumoChapters : LumoList
@end
@implementation LumoChapters
- (CGFloat)wanted { return 80 + 44 * chapters.count; }
- (void)refresh {
    [self heading:self.config[@"chapters"] ?: @"" rows:chapters.count];
    NSInteger current = chapterAt(controls.position);
    for (NSInteger i = 0; i < (NSInteger)chapters.count; i++)
        [self row:i text:[NSString stringWithFormat:@"  %@   %@", timestamp([chapters[i][@"start"] intValue]), chapters[i][@"title"]]
         selected:i == current tag:i];
    [self showRow:current scroll:-1];
}
- (void)pick:(NSButton *)sender {
    [controls seekTo:[chapters[sender.tag][@"start"] doubleValue]];
    [self removeFromSuperview];
}
@end

@interface LumoEpisodes : LumoList
@property NSNumber *season;
@end
@implementation LumoEpisodes
- (NSIndexSet *)rows {
    return [episodes[@"seasons"] indexesOfObjectsPassingTest:^BOOL(NSNumber *season, NSUInteger i, BOOL *stop) {
        return [season isEqual:self.season];
    }];
}
- (CGFloat)wanted {
    if (!_season) _season = episodes[@"seasons"][episodeIndex()];
    return 80 + 44 * MAX(1, self.rows.count) + ([episodes[@"searching"] boolValue] ? 26 : 0);
}
- (void)refresh {
    CGFloat scroll = self.list ? NSMinY(self.list.contentView.bounds) : -1;
    [self showSeason:scroll];
}
- (void)showSeason:(CGFloat)scroll {
    NSIndexSet *rows = self.rows;
    [self heading:_season.integerValue ? fill(self.config[@"season"], @[_season]) : self.config[@"specials"] ?: @"" rows:rows.count];
    NSArray *all = seasonList();
    NSInteger place = [all indexOfObject:_season];
    CGFloat top = NSHeight(self.bounds) - 44;
    if (all.count > 1) {
        NSButton *before = [self button:@"‹" frame:NSMakeRect(268,top,34,30) action:@selector(turn:) tag:-1];
        NSButton *after = [self button:@"›" frame:NSMakeRect(308,top,34,30) action:@selector(turn:) tag:1];
        before.enabled = place > 0;
        after.enabled = place + 1 < (NSInteger)all.count;
    }
    if ([episodes[@"searching"] boolValue]) {
        NSTextField *note = [NSTextField labelWithString:self.config[@"searching"] ?: @""];
        note.font = [NSFont systemFontOfSize:12];
        note.textColor = [NSColor colorWithWhite:1 alpha:0.6];
        note.frame = NSMakeRect(20,10,350,18);
        [self addSubview:note];
        NSRect list = self.list.frame;
        list.origin.y += 26;
        list.size.height -= 26;
        self.list.frame = list;
    }
    __block NSInteger row = 0, current = 0;
    [rows enumerateIndexesUsingBlock:^(NSUInteger i, BOOL *stop) {
        BOOL playing = (NSInteger)i == episodeIndex();
        NSString *label = episodes[@"labels"][i], *name = episodes[@"names"][i], *number = episodeNumber(label);
        if (number) label = name.length ? [NSString stringWithFormat:@"%@.  %@", number, name] : fill(self.config[@"episode"], @[number]);
        NSString *mark = playing ? @"▶" : [episodes[@"watched"][i] boolValue] ? @"✓" : @"    ";
        if (playing) current = row;
        [self row:row++ text:[NSString stringWithFormat:@"  %@   %@", mark, label] selected:playing tag:i];
    }];
    [self showRow:current scroll:scroll];
}
- (void)turn:(NSButton *)sender {
    NSArray *all = seasonList();
    NSInteger place = [all indexOfObject:_season] + sender.tag;
    if (place < 0 || place >= (NSInteger)all.count) return;
    _season = all[place];
    [self place];
    [self showSeason:-1];
}
- (void)pick:(NSButton *)sender {
    if (sender.tag == episodeIndex()) [self removeFromSuperview];
    else openEpisode(sender.tag);
}
@end

// Both live above the controls: those fade out while the card has to stay.
@interface LumoCard : NSView
@property double deadline, total; // deadline 0 = over the credits, until the end of the file
@property NSTextField *heading;
@property NSView *bar;
@end

static __weak LumoCard *card;
static __weak NSButton *skipButton;
static double skipUntil;

// Always above the bottom buttons: moving down with the controls would slip away from the pointer.
// Beside an open panel, not over it.
static void placeOffer(NSView *view) {
    NSView *side = controls.panel ?: controls.ratePanel ?: (controls.stats.hidden ? nil : controls.stats);
    CGFloat right = side ? NSMinX(side.frame) - 16 : NSWidth(overlay.bounds) - 32;
    [view setFrameOrigin:NSMakePoint(MAX(20, right - NSWidth(view.frame)), 120)];
}

static void dismissCard(void) {
    creditsDismissed = YES;
    [card removeFromSuperview];
    card = nil;
}
static void hideSkip(void) {
    [skipButton removeFromSuperview];
    skipButton = nil;
}

@implementation LumoCard
- (NSButton *)button:(NSString *)text x:(CGFloat)x action:(SEL)action main:(BOOL)main {
    NSButton *button = [NSButton buttonWithTitle:text ?: @"" target:self action:action];
    button.frame = NSMakeRect(x,16,156,34);
    button.bordered = NO;
    button.refusesFirstResponder = YES;
    button.wantsLayer = YES;
    button.layer.cornerRadius = 8;
    button.font = [NSFont systemFontOfSize:14 weight:NSFontWeightSemibold];
    button.contentTintColor = main ? NSColor.blackColor : NSColor.whiteColor;
    button.layer.backgroundColor = (main ? accent() : [NSColor colorWithWhite:1 alpha:0.12]).CGColor;
    [self addSubview:button];
    return button;
}
- (instancetype)initWithConfig:(NSDictionary *)config credits:(BOOL)credits {
    if (!(self = [super initWithFrame:NSMakeRect(NSWidth(overlay.bounds)-392,120,360,146)])) return nil;
    self.autoresizingMask = NSViewMinXMargin;
    self.wantsLayer = YES;
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0.065 green:0.075 blue:0.10 alpha:0.96].CGColor;
    self.layer.cornerRadius = 16;
    _heading = [NSTextField labelWithString:@""];
    _heading.font = [NSFont monospacedDigitSystemFontOfSize:13 weight:NSFontWeightRegular];
    _heading.textColor = [NSColor colorWithWhite:1 alpha:0.7];
    _heading.frame = NSMakeRect(20,112,320,18);
    [self addSubview:_heading];

    NSInteger next = episodeIndex() + 1;
    NSString *label = episodes[@"labels"][next], *name = episodes[@"names"][next], *number = episodeNumber(label);
    if (number) label = fill(config[@"episodeLine"], @[episodes[@"seasons"][next], number]);
    NSTextField *title = [NSTextField labelWithString:name.length ? [NSString stringWithFormat:@"%@ · %@", label, name] : label];
    title.font = [NSFont systemFontOfSize:17 weight:NSFontWeightSemibold];
    title.lineBreakMode = NSLineBreakByTruncatingTail;
    title.toolTip = title.stringValue;
    title.frame = NSMakeRect(20,82,320,24);
    [self addSubview:title];

    NSView *track = [[NSView alloc] initWithFrame:NSMakeRect(20,66,320,4)];
    track.wantsLayer = YES;
    track.layer.cornerRadius = 2;
    track.layer.backgroundColor = [NSColor colorWithWhite:1 alpha:0.2].CGColor;
    [self addSubview:track];
    _bar = [[NSView alloc] initWithFrame:NSMakeRect(20,66,0,4)];
    _bar.wantsLayer = YES;
    _bar.layer.cornerRadius = 2;
    _bar.layer.backgroundColor = accent().CGColor;
    [self addSubview:_bar];
    [self button:config[@"watch"] x:20 action:@selector(watch:) main:YES];
    [self button:config[@"cancel"] x:184 action:@selector(cancel:) main:NO];
    _deadline = credits ? 0 : uptime() + 10;
    _total = MAX(1, self.remaining);
    return self;
}
- (double)remaining {
    return MAX(0, _deadline ? _deadline - uptime() : (controls.duration - controls.position) / controls.playbackRate);
}
- (void)tick:(NSDictionary *)config {
    double left = self.remaining;
    int seconds = ceil(left);
    _heading.stringValue = fill(config[@"nextIn"], @[[NSString stringWithFormat:@"%d:%02d", seconds/60, seconds%60]]);
    [_bar setFrameSize:NSMakeSize(320 * MIN(1, 1 - left / _total), 4)];
    placeOffer(self);
}
- (void)watch:(id)sender {
    // Over the credits or after the end: this episode counts as watched.
    finished = YES;
    openEpisode(episodeIndex() + 1);
}
- (void)cancel:(id)sender { dismissCard(); }
- (void)mouseDown:(NSEvent *)event {}
@end

static void offerNext(NSDictionary *config, BOOL credits) {
    hideSkip();
    LumoCard *view = [[LumoCard alloc] initWithConfig:config credits:credits];
    [overlay addSubview:view];
    card = view;
}

static void offerDuringCredits(NSDictionary *config) {
    double position = controls.position, duration = controls.duration;
    if (duration <= 0 || !hasNext()) return;
    if (position < creditsAt(duration)) {
        // Rewound to the story: offer it again at the next credits.
        if (card) [card removeFromSuperview];
        card = nil;
        creditsDismissed = NO;
        return;
    }
    // Too late for a card: the end of the file starts its own countdown.
    if (card || creditsDismissed || duration - position < 5 || controls.paused || !controls.hiddenControls) return;
    offerNext(config, YES);
}

// Once per opening. The pointer brings the controls up on its way here, so they do not hide the button.
static void offerSkip(NSDictionary *config) {
    double end = introEnd(controls.position);
    if (end < 0) {
        skipOffered = NO;
        hideSkip();
        return;
    }
    if (skipButton && uptime() > skipUntil) hideSkip();
    if (!skipOffered && !card && end - controls.position > 5 && !controls.paused && controls.hiddenControls) {
        skipOffered = YES;
        skipUntil = uptime() + 10;
        NSButton *button = [NSButton buttonWithTitle:config[@"skipIntro"] ?: @"" target:controls action:@selector(skipIntro:)];
        button.bordered = NO;
        button.refusesFirstResponder = YES;
        button.wantsLayer = YES;
        button.layer.cornerRadius = 10;
        button.layer.backgroundColor = [NSColor colorWithSRGBRed:0.065 green:0.075 blue:0.10 alpha:0.96].CGColor;
        button.font = [NSFont systemFontOfSize:15 weight:NSFontWeightSemibold];
        button.contentTintColor = NSColor.whiteColor;
        CGFloat width = button.fittingSize.width + 40;
        button.frame = NSMakeRect(NSWidth(overlay.bounds)-32-width,120,width,44);
        button.autoresizingMask = NSViewMinXMargin;
        [overlay addSubview:button];
        skipButton = button;
    }
    if (skipButton) placeOffer(skipButton);
}

// libmpv also reports the end when the connection breaks. Only the real end finishes the episode.
static BOOL atEnd(void) {
    return controls.duration <= 0 || controls.duration - controls.position <= MIN(60, MAX(2, controls.duration * 0.02));
}

// 0 = go on, otherwise the status for poll. The last frame stays under the countdown.
static int endOfFile(NSDictionary *config) {
    if (!atEnd()) return 3;
    if (!hasNext() || creditsDismissed) return 2;
    if (!card) offerNext(config, NO);
    else if (!card.deadline || !card.remaining) [card watch:nil];
    return stopped ? 2 : 0;
}
