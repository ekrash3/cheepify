// swiftc ios/App/App/FeedParser.swift tests/swift-feed/main.swift -o /tmp/feed && /tmp/feed
import Foundation
func check(_ ok: Bool, _ what: String) { if !ok { print("FAIL", what); exit(1) } }
let rss = """
<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Feed</title><link>https://x.test</link>
<item><title><![CDATA[Why <i>octopuses</i> dream &amp; forget]]></title><link>https://x.test/a</link><description>&lt;p&gt;Sleep &amp;amp; memory, it&amp;#8217;s odd.&lt;/p&gt;</description><media:content url="p"><media:title>Photo</media:title><title>Wrong</title></media:content><pubDate>Thu, 24 Dec 2026 19:00:00 +0000</pubDate></item>
<item><title>Second</title><guid>https://x.test/b</guid><content:encoded><![CDATA[<p>Body text.</p>]]></content:encoded><pubDate>Thu, 24 Dec 2026 19:00:00 GMT</pubDate></item>
<item><title>No link</title></item>
<item><title>Third</title><link>https://x.test/c</link></item><broken
"""
let r = FeedParser.parse(Data(rss.utf8))
check(r.count == 3, "three items before the break, got \(r.count)")
check(r[0].title == "Why octopuses dream & forget", r[0].title)
check(r[0].summary == "Sleep & memory, it\u{2019}s odd.", r[0].summary)
check(r[0].time == 1798138800000 && r[1].time == r[0].time, "\(r[0].time) \(r[1].time)")
check(r[1].url == "https://x.test/b" && r[1].summary == "Body text.", r[1].url + r[1].summary)
let atom = """
<feed xmlns="http://www.w3.org/2005/Atom"><title>F</title><entry><title type="html">Atom one</title><link rel="self" href="https://x.test/self"/><link rel="alternate" href="https://x.test/1"/><id>tag:1</id><published>2026-12-24T14:00:00-05:00</published><updated>2026-12-25T00:00:00Z</updated><summary>Hi</summary></entry></feed>
"""
let a = FeedParser.parse(Data(atom.utf8))
check(a.count == 1 && a[0].url == "https://x.test/1" && a[0].time == 1798138800000, "\(a)")
check(FeedParser.parse(Data(rss.utf8), limit: 1).count == 1, "limit")
check(FeedParser.parse(Data("<html><body>Sign in".utf8)).isEmpty, "a web page is not a feed")
let site = URL(string: "https://x.test/hub")!
check(FeedParser.feedLink("<head><link rel='alternate' type='application/rss+xml' title='Comments' href='/comments'><link href=\"/new.xml\" type=\"application/rss+xml\" rel=\"alternate\"></head>", base: site)?.absoluteString == "https://x.test/new.xml", "feed link")
let found = FeedParser.links("<a href='/article/one-long-slug'><img alt=x></a><a class=c href='/article/one-long-slug'><h3>Why teams &amp; firms fail at change</h3></a><a href='/article/two-long-slug'>Read more</a><a href='/about/a-page-about-us'>All about our people and our work</a><a href='https://other.test/article/xx-long-slug'>Another site with a long headline</a>", base: site, prefix: "/article/")
check(found.count == 1 && found[0].title == "Why teams & firms fail at change" && found[0].url == "https://x.test/article/one-long-slug", "\(found)")
check(FeedParser.isFree("{\"isAccessibleForFree\": true}") == true && FeedParser.isFree("{\"isAccessibleForFree\":\"False\"}") == false, "labels")
check(FeedParser.isFree("{\"isAccessibleForFree\":true,\"hasPart\":{\"isAccessibleForFree\":false}}") == false, "part paywalled")
check(FeedParser.isFree("<meta property=\"article:content_tier\" content=\"free\">") == true && FeedParser.isFree("<meta content='locked' name='article:content_tier'>") == false && FeedParser.isFree("<p>x") == nil, "tier")
check(FeedParser.words("<p class=a>One two <b>three</b></p><pre>no no</pre><p>four</p>") == 4, "words")
check(FeedParser.links("<a href='/article/one-long-slug'>Economics and Global Commerce</a>", base: site, prefix: "/article/").isEmpty, "a section name is not a headline")
print("feed parser ok")
