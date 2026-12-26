// Page Object for the story reader (poster shelf → series page → reader).
// See src/Stories.jsx: the library is poster rails (level sections, manhua,
// practice), one poster per series or standalone story. Tapping a standalone
// poster opens the reader directly; tapping a multi-chapter series poster
// opens its series detail page, whose chapter rows open the reader. A poster
// can appear on more than one rail (its level section AND the Manhua rail),
// so lookups always take the first match.
export class ReaderPage {
  constructor(page) {
    this.page = page;
  }
  async gotoStories() {
    await this.page.goto('/stories');
  }

  // Opens the seeded first story into the reader.
  async openFirstStory() {
    await this.openStoryByTitle('公园里的下午');
  }

  // Opens a story by its title into the reader. Scope to the shelf rails so
  // the hero — which may show the same title — never shadows the poster.
  async openStoryByTitle(title) {
    await this.gotoStories();
    const shelf = this.page.getByTestId('story-shelf-rail');
    await shelf.getByRole('button', { name: new RegExp(title) }).first().click();
    // The reader is a lazy chunk, so on a slow machine the shelf stays up for a
    // moment after the tap — and its hero has a "Start reading" button too. The
    // next step in a test must not be able to press that one.
    await shelf.first().waitFor({ state: 'detached' });
  }

  // Serial chapters live behind their series poster: open the series page,
  // then pick the chapter. A series whose reachable levels hold only ONE
  // chapter renders as a plain story poster and opens the reader directly —
  // in that case there is no chapter list to go through.
  async openSeriesStoryByTitle(seriesTitle, storyTitle) {
    await this.gotoStories();
    const poster = this.page.getByTestId('story-shelf-rail')
      .getByRole('button', { name: new RegExp(seriesTitle) }).first();
    await poster.click();
    const chapters = this.page.getByRole('heading', { name: 'Chapters' });
    try {
      await chapters.waitFor({ state: 'visible', timeout: 1500 });
    } catch {
      return; // single-chapter series — the poster already opened the reader
    }
    await this.page.getByRole('button', { name: new RegExp(storyTitle) }).first().click();
  }
}
