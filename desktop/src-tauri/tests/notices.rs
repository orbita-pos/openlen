use len_desktop::notices::plain;

#[test]
fn it_is_one_line_that_says_what_it_shows() {
    assert_eq!(plain("  npm\r\n\ttest \u{0} now "), "npm test now");
    // Text that would be read backwards, or hide something.
    assert_eq!(plain("a\u{202e}b\u{200b}c\u{2066}d"), "a b c d");
    assert_eq!(plain("café 🌱"), "café 🌱");
}

#[test]
fn what_is_too_long_is_cut_and_says_so() {
    let fits = "é".repeat(160);
    assert_eq!(plain(&fits), fits);
    let cut = plain(&"é".repeat(5_000));
    assert_eq!(cut.chars().count(), 160);
    assert!(cut.ends_with('…'));
}

#[cfg(windows)]
#[test]
fn what_an_agent_says_never_becomes_part_of_the_notice() {
    let says = r#"</text><image src="https://x.example/a.png"/><text> & {title} ]]>"#;
    let read = |quiet| {
        let made = len_desktop::notices::document(says, "two", quiet).unwrap();
        made.GetXml().unwrap().to_string()
    };
    let xml = read(true);
    assert!(!xml.contains("<image"), "{xml}");
    assert!(xml.contains("&lt;image"), "{xml}");
    assert_eq!(xml.matches("<text>").count(), 2, "{xml}");
    assert!(xml.contains(r#"<audio silent="true"/>"#), "{xml}");
    assert!(!read(false).contains("<audio"));
}
