# The Library of Babel

A functional, complete, true-to-scale re-creation of the [Library of Babel](https://en.wikipedia.org/wiki/The_Library_of_Babel) [[.pdf](https://libraryofbabel.app/pdf/Borges-The-Library-of-Babel.pdf)].

This version is a browser game. Walk through the rooms, read any book on the shelves, and search for the one that contains your text.

Play it at [thelibraryofbabel.pages.dev](https://thelibraryofbabel.pages.dev).

![The librarian in a hexagonal room of the library](docs/screenshot.webp)

![An open book, with the text of a search marked on the page](docs/book.webp)

## What is it? (from Tom Snelling)

The Library of Babel is a short story written by [Jorge Luis Borges](https://en.wikipedia.org/wiki/Jorge_Luis_Borges).

It describes a library made up of an “indefinite, perhaps infinite” number of hexagonal rooms, each lined on four sides by a bookshelf of five shelves, each shelf containing thirty-two books. Each book is four hundred and ten pages of forty lines, each line of eighty characters.

In the story, each book is made up of “twenty-five orthographic symbols” consisting of twenty-two lowercase letters, the comma, the full-stop, and the space. This version expands that to thirty-two symbols: the twenty-six lower-case letters of the English alphabet, the comma, full-stop, exclamation mark, question mark, hyphen, and space.

In its pages, the library contains every possible combination of these characters. No two books are the same — meaning that the library is “total — perfect, complete, and whole”. Everything that ever has been, or ever will be written using these thirty-two characters is contained somewhere within the library.

> All—the detailed history of the future, the autobiographies of the archangels, the faithful catalog of the Library, thousands and thousands of false catalogs, the proof of the falsity of those false catalogs, a proof of the falsity of the true catalog, the gnostic gospel of Basilides, the commentary upon that gospel, the commentary on the commentary on that gospel, the true story of your death, the translation of every book into every language, the interpolations of every book into all books, the treatise Bede could have written (but did not) on the mythology of the Saxon people, the lost books of Tacitus.

## Run it

You need Node 20.19 or later and Yarn.

```
yarn install --ignore-engines
yarn build
yarn start
```

Then open `http://localhost:3000`.

## Sharing a place

Links can open a room, a wall, or a particular page. For example, `/at/1.2.3.4.5` opens room 1, wall 2, shelf 3, book 4, page 5.

On the Pages site, a search or random book gets a short ID. The browser sends the seed, search mode and search text to a Cloudflare Worker. Anyone with the link can recover that text. Walking to a nearby room adds an offset to the ID.

The game keeps your bookmarks and saved game in this browser. The shared cache can drop old links when it fills up. Open a local bookmark and use Share to restore its link.

For a local Pages build, run the [room link service](links/README.md) alongside the game. The Koa server uses its own store.

## Credits

Based on [babel](https://github.com/tdjsnelling/babel) by Tom Snelling, which is based on the short story [The Library of Babel](https://en.wikipedia.org/wiki/The_Library_of_Babel) by Jorge Luis Borges.

The music, “The Lamps, Unceasing”, was made with [ACE Music](https://acemusic.ai).

## License

The game and server code are licensed under the [GNU General Public License, version 3 (GPL-3.0)](LICENSE).

The typeface is [IM Fell DW Pica](https://iginomarini.com/fell/) by Igino Marini, under the [SIL Open Font License](https://openfontlicense.org).
