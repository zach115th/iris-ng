/* IRIS pickers (IRIS-NG-v2.32.0): bootstrap-select 1.13.18's `$.fn.selectpicker`, ajax-bootstrap-select 1.4.5's
 * `$.fn.ajaxSelectPicker` and bootstrap-multiselect 1.1.1's `$.fn.multiselect`, drawn by Tom Select 2.7. The call sites
 * keep their calls; the pickers keep their markup, look and behaviour.
 *
 * - The <select> is the source of truth, as it was for the three plugins: a choice sets the options' `selected` flags
 *   and fires the select's native `change` (and, for bootstrap-select, `changed.bs.select` with clickedIndex,
 *   isSelected and the previous value); 'val', 'refresh', 'dataprovider', 'select', ... change the <select> and the
 *   picker reads it again. Tom Select never writes the <select> (`updateOriginalInput` is replaced) and fires no
 *   events of its own on it.
 * - The markup is the old plugins': the <select> inside `div.bootstrap-select` (or `span.multiselect-native-select`),
 *   a `.dropdown-toggle` control, a `.dropdown-menu` with `.bs-searchbox`, `div.inner > ul > li > a`, group headers
 *   and dividers - so css/picker_compat.css (the two plugins' stylesheets, verbatim) and the theme draw them as
 *   before. Tom Select's own stylesheet is not loaded. The control is Tom Select's <div>, not a <button>.
 * - What Tom Select would do differently is replaced: an option's activation on hover, Backspace removing a choice,
 *   Ctrl+A, the arrow keys (bootstrap-select's wrap around), Escape (it reaches a dialog's own Escape handler again,
 *   as it did), which option is active when the menu opens, the search box cleared on close.
 * Text is set as text. The ajax search is ajax-bootstrap-select's own logic (cache, request delay, ignored keys,
 * status line, the empty title), on its options and locale.
 */
(function ($) {
    'use strict';
    if (!$ || typeof TomSelect === 'undefined') { return; }

    var EVENT_KEY = '.bs.select';
    var KEY = {TAB: 9, ENTER: 13, ESC: 27, SPACE: 32, UP: 38, DOWN: 40};
    var KEY_CHARS = {32: ' ', 59: ';'};
    (function () {
        var i;
        for (i = 48; i <= 57; i++) { KEY_CHARS[i] = String(i - 48); }
        for (i = 96; i <= 105; i++) { KEY_CHARS[i] = String(i - 96); }
        for (i = 65; i <= 90; i++) { KEY_CHARS[i] = String.fromCharCode(i); }
    })();
    var bsSeq = 0;

    function words(s) { return String(s || '').split(/\s+/).filter(Boolean); }
    function make(tag, cls) { var e = document.createElement(tag); if (cls) { e.className = cls; } return e; }
    function isTitleOption(o) { return !!o && o.classList.contains('bs-title-option'); }
    function each(list, fn) { Array.prototype.forEach.call(list, fn); }
    function contains(root, el) { return !!(root && el && (root === el || root.contains(el))); }

    // bootstrap-select's two tag strips, as walks (code scanning #57: the patterns read as an incomplete sanitizer).
    // Neither result is markup: the tooltip goes into the control's title property, the search key is only compared.
    // tooltipText = s.replace(/<[^>]*>?/g, ''): a '<' through the next '>', or to the end when none follows.
    function tooltipText(s) {
        var kept = [], i = 0, n = s.length;
        while (i < n) {
            if (s.charAt(i) === '<') {
                var j = s.indexOf('>', i + 1);
                if (j === -1) { break; }
                i = j + 1;
                continue;
            }
            kept.push(s.charAt(i));
            i++;
        }
        return kept.join('');
    }
    // searchKey = s.replace(/<[^>]+>/g, ''): a '<', at least one character, then the next '>'; a '<' with no '>'
    // after it, or right before one, stays.
    function searchKey(s) {
        var kept = [], i = 0, n = s.length;
        while (i < n) {
            if (s.charAt(i) === '<') {
                var j = s.indexOf('>', i + 1);
                if (j > i + 1) { i = j + 1; continue; }
            }
            kept.push(s.charAt(i));
            i++;
        }
        return kept.join('');
    }

    // bootstrap-select's getSelectValues(): the selected, enabled options' values; a single select gives one value or null
    // Tom Select's destroy() without its last step, which writes the <select>'s first markup back (its options as they
    // were, their choice lost): the old plugins left the <select> as it was
    function teardown(ts) {
        ts.trigger('destroy');
        ts.off();
        if (ts.wrapper.parentNode) { ts.wrapper.parentNode.removeChild(ts.wrapper); }
        if (ts.dropdown.parentNode) { ts.dropdown.parentNode.removeChild(ts.dropdown); }
        if (typeof ts._destroy === 'function') { ts._destroy(); }
        ts.input.classList.remove('tomselected', 'ts-hidden-accessible');
        delete ts.input.tomselect;
    }

    // where Popper (Bootstrap's dropdown) put a menu: at the control's left edge, under it - or over it, the menu's
    // outer height (margins included) above - in whole pixels from the wrapper
    function placeMenu(wrapper, control, menu, above) {
        var wr = wrapper.getBoundingClientRect(), cr = control.getBoundingClientRect(), cs = getComputedStyle(menu);
        var top = above ? Math.round(cr.top - wr.top) - (menu.offsetHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0))
                        : Math.round(cr.bottom - wr.top);
        menu.style.position = 'absolute';
        menu.style.left = Math.round(cr.left - wr.left) + 'px';
        menu.style.top = top + 'px';
        menu.style.bottom = 'auto';
    }

    // Bootstrap's dropdown closed an open menu on a click outside it, and on a Tab key-up outside it
    function outsideClick(picker) {
        picker.onDocClick = function (e) {
            if (e.type === 'keyup' && (e.which || e.keyCode) !== KEY.TAB) { return; }
            if (picker.ts.isOpen && !contains(picker.wrapper, e.target) && !contains(picker.menu, e.target)) { picker.close(); }
        };
        document.addEventListener('click', picker.onDocClick);
        document.addEventListener('keyup', picker.onDocClick);
    }

    function getSelectValues(select, selectedOptions) {
        var value = [], options = selectedOptions || select.selectedOptions;
        for (var i = 0; i < options.length; i++) {
            var opt = options[i];
            if (!(opt.disabled || (opt.parentNode.tagName === 'OPTGROUP' && opt.parentNode.disabled))) { value.push(opt.value); }
        }
        if (!select.multiple) { return value.length ? value[0] : null; }
        return value;
    }

    // ------------------------------------------------------------------ the Tom Select plugin every picker uses
    TomSelect.define('iris_compat', function () {
        var self = this;
        var compat = function () { return self.irisCompat || null; };
        var original = {onKeyDown: self.onKeyDown, onOptionSelect: self.onOptionSelect, setActiveOption: self.setActiveOption,
                        close: self.close, onBlur: self.onBlur};
        // the compat layer writes the <select>; Tom Select fires no change / input events of its own
        self.hook('instead', 'updateOriginalInput', function () {});
        self.hook('instead', 'positionDropdown', function () { var c = compat(); if (c) { c.position(); } });
        // no activation on hover, no Backspace / Delete / Ctrl+A / Left / Right on the choices
        self.hook('instead', 'onOptionHover', function () {});
        self.hook('instead', 'deleteSelection', function () { return false; });
        self.hook('instead', 'selectAll', function () {});
        self.hook('instead', 'advanceSelection', function () {});
        // the query is the box's text as typed (bootstrap-select did not trim it)
        self.hook('instead', 'inputValue', function () { return self.control_input ? self.control_input.value : ''; });
        // closing keeps the search text: bootstrap-select cleared it on the next click of its button
        self.hook('instead', 'close', function () { return original.close.call(self, false); });
        // focus leaving the control closes nothing: the old plugins' menus were Bootstrap dropdowns, closed by a click
        // outside (see outsideClick), the toggle, Escape or a choice - never by a blur. Tom Select's own blur() (an
        // outside mousedown) still closes.
        self.hook('instead', 'onBlur', function (evt) {
            var c = compat();
            if (!c || !evt) { return original.onBlur.call(self, evt); }
            var to = evt.relatedTarget;
            if (to && (contains(c.wrapper, to) || contains(c.menu, to))) { return; }
            self.isFocused = false;
            self.ignoreFocus = false;
            self.refreshState();
            self.trigger('blur');
        });
        self.hook('instead', 'onClick', function () { var c = compat(); if (c) { c.toggle(); } });
        self.hook('instead', 'onOptionSelect', function (evt, option) {
            var c = compat();
            return c ? c.choose(evt, option, false) : original.onOptionSelect.call(self, evt, option);
        });
        self.hook('instead', 'onKeyDown', function (e) {
            var c = compat();
            if (c && c.keydown(e)) { return; }
            return original.onKeyDown.call(self, e);
        });
        self.hook('instead', 'setActiveOption', function (option, scroll) {
            var c = compat();
            if (c && c.noActiveOption) { return; }
            return original.setActiveOption.call(self, option, scroll);
        });
        self.hook('after', 'refreshOptions', function () { var c = compat(); if (c) { c.afterRender(); } });
        self.hook('after', 'setActiveOption', function () { var c = compat(); if (c && c.decorateActive) { c.decorateActive(); } });
        self.hook('after', 'clearActiveOption', function () { var c = compat(); if (c && c.decorateActive) { c.decorateActive(); } });
    });

    // ------------------------------------------------------------------ bootstrap-select

    var BS_DEFAULTS = {
        noneSelectedText: 'Nothing selected',
        noneResultsText: 'No results matched {0}',
        countSelectedText: function (numSelected) { return (numSelected === 1) ? '{0} item selected' : '{0} items selected'; },
        selectAllText: 'Select All',
        deselectAllText: 'Deselect All',
        multipleSeparator: ', ',
        styleBase: 'btn',
        style: 'btn-light',
        size: 'auto',
        title: null,
        selectedTextFormat: 'values',
        width: false,
        showSubtext: false,
        showTick: false,
        dropupAuto: true,
        liveSearch: false,
        liveSearchPlaceholder: null,
        actionsBox: false,
        maxOptions: false,
        selectOnTab: false
    };
    // the classes bootstrap-select left off the wrapper when it copied the select's
    var NOT_COPIED = /selectpicker|mobile-device|bs-select-hidden|validate\[.*\]/gi;

    function BsPicker(select, options) {
        this.select = select;
        this.$select = $(select);
        this.multiple = select.multiple;
        this.options = options;
        this.selectId = 'bs-select-' + (++bsSeq);
        this.titleOption = null;
        this.changedArguments = null;
        this.prevActive = null;
        this.keyHistory = '';
        this.keyTimer = null;
        this.viewTabindex = undefined;
        this.ajax = null;
        this.lastNoResults = null;
        this.init();
    }

    BsPicker.prototype.setPlaceholder = function () {
        var o = this.options, el = this.select;
        if (!o.title || this.multiple) { return false; }
        if (!this.titleOption) { this.titleOption = document.createElement('option'); }
        var titleNotAppended = !this.titleOption.parentNode;
        var selectedIndex = el.selectedIndex, selectedOption = el.options[selectedIndex];
        var selectTitle = false;
        if (titleNotAppended) {
            this.titleOption.className = 'bs-title-option';
            this.titleOption.value = '';
            selectTitle = !selectedOption || (selectedIndex === 0 && selectedOption.defaultSelected === false && this.$select.data('selected') === undefined);
        }
        if (titleNotAppended || this.titleOption.index !== 0) { el.insertBefore(this.titleOption, el.firstChild); }
        if (selectTitle) { el.selectedIndex = 0; }
        return true;
    };

    // what bootstrap-select listed: every option but the title and hidden ones, the groups numbered from 1, the links'
    // classes ('opt' inside a group, the option's and the group's own)
    BsPicker.prototype.optionData = function () {
        var out = [], groups = [], order = 0, optID = 0;
        var visible = function (o) { return !(o.hidden || o.getAttribute('data-hidden') === 'true' || o.getAttribute('data-divider') === 'true'); };
        var add = function (o, group, id) {
            if (isTitleOption(o) || !visible(o)) { return; }
            var cls = ((o.className || '') + (group ? ' ' + (group.className || '') : '')).trim();
            if (id) { cls = ('opt ' + cls).trim(); }
            out.push({value: o.value, text: o.textContent, disabled: o.disabled || !!(group && group.disabled),
                      subtext: o.getAttribute('data-subtext') || '', tokens: o.getAttribute('data-tokens') || '',
                      optgroup: id ? 'g' + id : undefined, optID: id || 0, cls: cls, style: o.style.cssText || '',
                      $order: ++order});
        };
        each(this.select.children, function (c) {
            if (c.tagName === 'OPTGROUP') {
                if (c.hidden || !Array.prototype.some.call(c.children, function (o) { return o.tagName === 'OPTION' && visible(o); })) { return; }
                optID++;
                groups.push({value: 'g' + optID, label: c.label, disabled: c.disabled, optID: optID, cls: c.className || '', $order: 1000000 + optID});
                each(c.children, function (o) { if (o.tagName === 'OPTION') { add(o, c, optID); } });
            } else if (c.tagName === 'OPTION') {
                add(c, null, 0);
            }
        });
        return {options: out, groups: groups};
    };

    // Tom Select's choices are the <select>'s selected options
    BsPicker.prototype.syncItems = function () {
        var vals = [];
        each(this.select.options, function (o) { if (o.selected && !isTitleOption(o)) { vals.push(o.value); } });
        this.ts.items = this.multiple ? vals : vals.slice(0, 1);
        this.ts.refreshState();
    };

    // read the <select> again (bootstrap-select's refresh): its options, the selection, the title, the disabled state
    BsPicker.prototype.pull = function () {
        var ts = this.ts;
        this.setPlaceholder();
        var d = this.optionData();
        ts.clearActiveOption();
        ts.clearOptions(function () { return false; });
        ts.clearOptionGroups();
        d.groups.forEach(function (g) { ts.addOptionGroup(g.value, g); });
        ts.addOptions(d.options);
        this.syncItems();
        ts.refreshOptions(false);
        this.checkDisabled();
        this.render();
        if (ts.isOpen) { this.position(); }
    };

    // a disabled picker: bootstrap-select's classes on a button that still takes focus (Tom Select's own disable is not
    // used - it moves the focus away); the compat layer refuses to open it
    BsPicker.prototype.checkDisabled = function () {
        var c = this.control, disabled = this.select.disabled;
        if (disabled) {
            this.wrapper.classList.add('disabled');
            c.classList.add('disabled');
            c.setAttribute('tabindex', '-1');
            c.setAttribute('aria-disabled', 'true');
            if (this.ts.isOpen) { this.close(); }
        } else {
            if (c.classList.contains('disabled')) {
                this.wrapper.classList.remove('disabled');
                c.classList.remove('disabled');
                c.setAttribute('aria-disabled', 'false');
            }
            c.setAttribute('tabindex', '-1');
        }
    };

    BsPicker.prototype.setStyle = function (newStyle, status) {
        var c = this.control.classList, prev = words(this.options.style);
        if (status === 'add') { words(newStyle).forEach(function (x) { c.add(x); }); return; }
        if (status === 'remove') { words(newStyle).forEach(function (x) { c.remove(x); }); return; }
        if (newStyle) { this.options.style = newStyle; }
        prev.forEach(function (x) { c.remove(x); });
        words(this.options.style).forEach(function (x) { c.add(x); });
    };

    // the control's text, title and placeholder state, as bootstrap-select's render() wrote them
    BsPicker.prototype.render = function () {
        var o = this.options, el = this.select;
        var placeholderSelected = this.setPlaceholder() && el.selectedIndex === 0;
        var selectedOptions = el.selectedOptions;
        var selectedCount = selectedOptions.length;
        this.control.classList.toggle('bs-placeholder', this.multiple ? !selectedCount : !getSelectValues(el, selectedOptions));
        var text = '';
        if (o.selectedTextFormat === 'static') {
            text = o.title === undefined || o.title === null ? '' : String(o.title);
        } else {
            var showCount = this.multiple && o.selectedTextFormat.indexOf('count') !== -1 && selectedCount > 1;
            if (showCount) {
                var countMax = o.selectedTextFormat.split('>');
                showCount = (countMax.length > 1 && selectedCount > countMax[1]) || (countMax.length === 1 && selectedCount >= 2);
            }
            if (!showCount) {
                if (!placeholderSelected) {
                    var parts = [];
                    for (var i = 0; i < selectedCount && i < 50; i++) {
                        var opt = selectedOptions[i];
                        var t = opt.title ? opt.title : opt.textContent.trim();
                        if (!opt.title && o.showSubtext && !this.multiple && opt.getAttribute('data-subtext')) { t += ' ' + opt.getAttribute('data-subtext'); }
                        parts.push(t);
                    }
                    text = parts.join(this.multiple ? o.multipleSeparator : '');
                    if (selectedCount > 49) { text += '...'; }
                }
            } else {
                var sel = ':not([hidden]):not([data-hidden="true"]):not([data-divider="true"])';
                var total = el.querySelectorAll('select > option' + sel + ', optgroup' + sel + ' option' + sel).length;
                var tr = typeof o.countSelectedText === 'function' ? o.countSelectedText(selectedCount, total) : o.countSelectedText;
                text = tr.replace('{0}', String(selectedCount)).replace('{1}', String(total));
            }
        }
        if (o.title === undefined || o.title === null) { o.title = el.hasAttribute('title') ? el.getAttribute('title') : undefined; }
        if (!text) { text = o.title !== undefined ? String(o.title) : o.noneSelectedText; }
        this.text.textContent = text;
        this.control.title = tooltipText(String(text)).trim();
        this.$select.trigger('rendered' + EVENT_KEY);
    };

    BsPicker.prototype.setWidth = function () {
        var w = this.options.width;
        this.menu.style.minWidth = '';
        this.wrapper.classList.remove('fit-width');
        if (w === 'fit') { this.wrapper.style.width = ''; this.wrapper.classList.add('fit-width'); }
        else if (w && w !== 'auto') { this.wrapper.style.width = String(w); }
        else { this.wrapper.style.width = ''; }
    };

    BsPicker.prototype.init = function () {
        var self = this, o = this.options, el = this.select;
        if (el.classList.contains('show-tick')) { o.showTick = true; }
        if (o.title === null) { o.title = el.hasAttribute('title') ? el.getAttribute('title') : undefined; }
        var origTabindex = el.getAttribute('tabindex');
        var copied = (el.getAttribute('class') || '').replace(NOT_COPIED, '').trim();
        var label = el.id ? document.querySelector('label[for="' + CSS.escape(el.id) + '"]') : null;
        this.setPlaceholder();
        var data = this.optionData();
        var plugins = ['iris_compat'];
        if (o.liveSearch) { plugins.push('dropdown_input'); }
        var tick = this.multiple || o.showTick;
        // bootstrap-select's markup, built as elements (text as text)
        var noResults = function (text) { var li = make('li', 'no-results'); li.textContent = text; return li; };
        this.ts = new TomSelect(el, {
            plugins: plugins,
            options: data.options,
            optgroups: data.groups,
            items: [],
            maxOptions: null,
            maxItems: this.multiple ? (o.maxOptions || null) : 1,
            hideSelected: false,
            closeAfterSelect: false,
            allowEmptyOption: true,
            openOnFocus: false,
            create: false,
            persist: true,
            selectOnTab: false,
            highlight: false,
            lockOptgroupOrder: false,
            searchField: ['text', 'subtext', 'tokens'],
            sortField: [{field: '$order'}],
            score: function (search) { return self.score(search); },
            refreshThrottle: 0,
            controlInput: o.liveSearch ? '<input type="search" class="form-control" autocomplete="off" role="combobox" aria-label="Search" aria-autocomplete="list">' : null,
            placeholder: '',
            wrapperClass: 'ts-wrapper',
            controlClass: o.styleBase + ' dropdown-toggle',
            dropdownClass: 'dropdown-menu',
            dropdownContentClass: 'inner show',
            itemClass: 'item',
            optionClass: 'option',
            render: {
                option: function (d) {
                    var li = make('li', ((d.optID ? 'optgroup-' + d.optID : '') + (d.disabled ? ' disabled' : '')).trim());
                    var a = make('a', 'dropdown-item' + (d.cls ? ' ' + d.cls : '') + (d.disabled ? ' disabled' : ''));
                    a.setAttribute('role', 'option');
                    if (d.style) { a.setAttribute('style', d.style); }
                    if (d.disabled) { a.setAttribute('aria-disabled', 'true'); }
                    a.setAttribute('tabindex', d.disabled ? '-1' : '0');
                    if (tick) { a.appendChild(make('span', ' bs-ok-default check-mark')); }
                    var text = make('span', 'text');
                    text.textContent = d.text;
                    if (d.subtext) { var sub = make('small', 'text-muted'); sub.textContent = d.subtext; text.appendChild(sub); }
                    a.appendChild(text);
                    li.appendChild(a);
                    return li;
                },
                item: function () { return make('div', 'item'); },
                optgroup_header: function (g) {
                    var li = make('li', ('dropdown-header ' + (g.cls || '')).trim() + ' optgroup-' + g.optID);
                    var text = make('span', 'text');
                    text.textContent = g.label;
                    li.appendChild(text);
                    return li;
                },
                optgroup: function (d) {
                    var g = document.createElement('div');
                    g.className = 'iris-optgroup';
                    g.setAttribute('data-iris-optid', String(d.group.optID));
                    g.appendChild(d.options);
                    return g;
                },
                no_results: function (d) {
                    if (self.ajax && self.ajax.active) { return null; }
                    self.lastNoResults = o.noneResultsText.replace('{0}', '"' + (d.input || '') + '"');
                    return noResults(self.lastNoResults);
                },
                loading: function () { return null; },
                // a query cleared on a picker with no options at all: bootstrap-select left its last "No results"
                // line in place (it rebuilt the list only from options)
                not_loading: function () {
                    if (self.lastNoResults === null || (self.ajax && self.ajax.active) || Object.keys(self.ts.options).length) { return null; }
                    return noResults(self.lastNoResults);
                }
            }
        });
        var ts = this.ts;
        ts.irisCompat = this;
        this.wrapper = ts.wrapper;
        this.control = ts.control;
        this.menu = ts.dropdown;
        this.inner = ts.dropdown_content;
        this.search = o.liveSearch ? ts.control_input : null;

        // the wrapper: bootstrap-select's classes, and the <select> inside it (bootstrap-select's own rule hides it)
        this.wrapper.className = ('dropdown bootstrap-select' + ((this.multiple || o.showTick) ? ' show-tick' : '') + ' ' + copied).trim();
        this.wrapper.style.width = '';
        this.wrapper.style.minWidth = '';
        this.wrapper.style.maxWidth = '';
        this.wrapper.insertBefore(el, this.wrapper.firstChild);
        el.classList.remove('ts-hidden-accessible', 'tomselected');
        if (origTabindex === null) { el.removeAttribute('tabindex'); } else { el.setAttribute('tabindex', origTabindex); }
        if (label) { label.setAttribute('for', el.id); }

        // the control: the old button's attributes and its inner structure, before Tom Select's items
        var c = this.control;
        var fo = document.createElement('div');
        fo.className = 'filter-option';
        fo.innerHTML = '<div class="filter-option-inner"><div class="filter-option-inner-inner"></div></div> ';
        c.insertBefore(fo, c.firstChild);
        this.text = fo.querySelector('.filter-option-inner-inner');
        c.setAttribute('role', 'combobox');
        c.setAttribute('aria-owns', this.selectId);
        c.setAttribute('aria-controls', this.selectId);
        c.setAttribute('aria-haspopup', 'listbox');
        c.setAttribute('aria-expanded', 'false');
        c.removeAttribute('aria-labelledby');
        if (el.id) { c.setAttribute('data-id', el.id); }
        ts.tabIndex = -1;
        c.setAttribute('tabindex', '-1');

        // the menu: search box, actions box, the list as a <ul> inside the scrolling box
        this.inner.id = this.selectId;
        this.inner.setAttribute('role', 'listbox');
        this.inner.setAttribute('tabindex', '-1');
        this.inner.removeAttribute('aria-labelledby');
        if (this.multiple) { this.inner.setAttribute('aria-multiselectable', 'true'); }
        this.ul = document.createElement('ul');
        this.ul.className = 'dropdown-menu inner show';
        this.ul.setAttribute('role', 'presentation');
        this.ul.style.marginTop = '0px';
        this.ul.style.marginBottom = '0px';
        this.menu.className = 'dropdown-menu';
        if (this.search) {
            var box = this.search.parentNode;
            box.className = 'bs-searchbox';
            this.search.classList.remove('dropdown-input');
            this.search.setAttribute('aria-controls', this.selectId);
            if (o.liveSearchPlaceholder !== null && o.liveSearchPlaceholder !== undefined) { this.search.setAttribute('placeholder', o.liveSearchPlaceholder); }
            else { this.search.removeAttribute('placeholder'); }
            // a click on the control clears the search first (bootstrap-select did), so Tom Select's own click handler,
            // which ignores clicks while there is a query, toggles the menu
            c.addEventListener('click', function () {
                if (self.search.value) { self.search.value = ''; ts.lastValue = ''; ts.lastQuery = null; }
            }, true);
            this.search.addEventListener('click', function (e) { e.stopPropagation(); });
            // Escape closes the menu and reaches the page (a dialog closes too, as it did): handled before Tom Select's
            // own listener, which would stop it
            this.search.addEventListener('keydown', function (e) {
                if ((e.which || e.keyCode) === KEY.ESC && ts.isOpen) { e.preventDefault(); self.close(); self.control.focus(); }
            }, true);
        }
        if (this.multiple && o.actionsBox) {
            var actions = document.createElement('div');
            actions.className = 'bs-actionsbox';
            actions.innerHTML = '<div class="btn-group btn-group-sm btn-block"><button type="button" class="actions-btn bs-select-all btn btn-light"></button>'
                              + '<button type="button" class="actions-btn bs-deselect-all btn btn-light"></button></div>';
            actions.querySelector('.bs-select-all').textContent = o.selectAllText;
            actions.querySelector('.bs-deselect-all').textContent = o.deselectAllText;
            this.menu.insertBefore(actions, this.inner);
            actions.addEventListener('click', function (e) {
                var b = e.target.closest('.actions-btn');
                if (!b) { return; }
                e.preventDefault();
                e.stopPropagation();
                if (self.search) { self.search.focus(); } else { self.control.focus(); }
                self.changeAll(b.classList.contains('bs-select-all'));
            });
        }
        // a click in the menu that chose nothing closed it (Bootstrap's dropdown did), but not one on a disabled option
        this.menu.addEventListener('click', function (e) {
            var t = e.target;
            if (contains(self.search, t) || t.closest('.bs-actionsbox') || t.closest('[data-selectable]')) { return; }
            var dis = t.closest('li.disabled');
            if (dis) { if (self.search) { self.search.focus(); } else { self.control.focus(); } return; }
            if (ts.isOpen) { self.close(); }
        });
        // keys on the list itself (a picker without a search box focuses its list when it opens)
        this.inner.addEventListener('keydown', function (e) { self.keydown(e); });

        outsideClick(this);
        // the <select>'s own focus moves to the control; the control takes the select's tabindex while focused
        this.onSelectFocus = function () { self.control.focus(); };
        el.addEventListener('focus', this.onSelectFocus);
        c.addEventListener('focus', function (e) {
            if (!e.isTrusted) { return; }
            var t = el.getAttribute('tabindex');
            self.viewTabindex = t;
            c.setAttribute('tabindex', t === null || t === 'null' ? '0' : t);
            el.setAttribute('tabindex', '-1');
        });
        c.addEventListener('blur', function (e) {
            if (!e.isTrusted || self.viewTabindex === undefined) { return; }
            if (self.viewTabindex === null) { el.removeAttribute('tabindex'); } else { el.setAttribute('tabindex', self.viewTabindex); }
            c.setAttribute('tabindex', '-1');
            self.viewTabindex = undefined;
        });

        ts.on('dropdown_open', function () {
            self.wrapper.classList.add('show');
            self.menu.classList.add('show');
            c.setAttribute('aria-expanded', 'true');
            self.position();
            self.$select.trigger('shown' + EVENT_KEY);
        });
        ts.on('dropdown_close', function () {
            self.wrapper.classList.remove('show');
            self.menu.classList.remove('show');
            c.setAttribute('aria-expanded', 'false');
            self.$select.trigger('hidden' + EVENT_KEY);
        });

        // a change of the <select> (a choice here, or one made by a page) redraws the control
        this.$select.on('change' + EVENT_KEY, function () {
            self.syncItems();
            self.decorateSelection();
            self.render();
            self.$select.trigger('changed' + EVENT_KEY, self.changedArguments);
            self.changedArguments = null;
        });
        if (el.hasAttribute('required')) {
            this.$select.on('invalid' + EVENT_KEY, function () {
                c.classList.add('bs-invalid');
                self.$select.on('rendered' + EVENT_KEY, function () {
                    if (this.validity.valid) { c.classList.remove('bs-invalid'); }
                    self.$select.off('rendered' + EVENT_KEY);
                });
            });
        }

        this.syncItems();
        ts.refreshOptions(false);
        this.checkDisabled();
        this.setStyle();
        this.render();
        this.setWidth();
        this.$select.data('selectpicker', this);
        this.$select.trigger('loaded' + EVENT_KEY);
    };

    // what a search matches: bootstrap-select's 'contains' over the text (tags stripped), subtext and tokens, upper-cased
    BsPicker.prototype.score = function (search) {
        var q = String(search || '').toUpperCase();
        if (this.ajax && this.ajax.active) { return function () { return 1; }; }
        return function (item) {
            if (!q) { return 1; }
            var fields = [searchKey(String(item.text || '')), item.subtext, item.tokens];
            for (var i = 0; i < fields.length; i++) {
                if (fields[i] && String(fields[i]).toUpperCase().indexOf(q) >= 0) { return 1; }
            }
            return 0;
        };
    };

    // Tom Select drew its options straight into the scrolling box: they go into the <ul>, the groups unwrapped with
    // bootstrap-select's dividers between a group and what is next to it
    BsPicker.prototype.afterRender = function () {
        var content = this.inner, ul = this.ul, pending = null;
        var nodes = Array.prototype.slice.call(content.children);
        ul.textContent = '';
        var divider = function (optID) {
            var last = ul.lastElementChild;
            if (!last || last.classList.contains('dropdown-divider')) { return; }
            var li = document.createElement('li');
            li.className = 'dropdown-divider' + (optID ? ' optgroup-' + optID + 'div' : '');
            ul.appendChild(li);
        };
        nodes.forEach(function (n) {
            if (n === ul) { return; }
            if (n.classList.contains('iris-optgroup')) {
                var optID = n.getAttribute('data-iris-optid');
                divider(optID);
                while (n.firstChild) { ul.appendChild(n.firstChild); }
                content.removeChild(n);
                pending = optID;
            } else {
                if (pending !== null && !n.classList.contains('no-results')) { divider(pending); }
                pending = null;
                ul.appendChild(n);
            }
        });
        content.appendChild(ul);
        if (ul.querySelector('li.option')) { this.lastNoResults = null; }
        var i = 0, id = this.selectId;
        each(ul.children, function (li) {
            if (li.classList.contains('option')) {
                li.removeAttribute('role');
                li.removeAttribute('aria-selected');
                if (li.firstElementChild) { li.firstElementChild.id = id + '-' + i; }
            }
            i++;
        });
        this.decorateSelection();
        this.applyActive();
        // the list changed: bootstrap-select sized its menu again on every search and refresh
        if (this.ts.isOpen) { this.position(); }
    };

    // which option is active, as bootstrap-select had it: a typed query's first match (but not an ajax answer's),
    // else a single select's chosen option, else none
    BsPicker.prototype.applyActive = function () {
        var ts = this.ts, q = this.search ? this.search.value : '';
        if (this.keepActive) { this.keepActive = false; this.decorateActive(); return; }
        if (q && !(this.ajax && this.ajax.active)) { this.decorateActive(); return; }
        var target = null;
        if (!q && !this.multiple && ts.items.length) { target = ts.getOption(ts.items[0]); }
        if (target && this.inner.contains(target)) { ts.setActiveOption(target, false); } else { ts.clearActiveOption(); }
        this.decorateActive();
    };

    BsPicker.prototype.decorateSelection = function () {
        var items = this.ts.items, multiple = this.multiple;
        each(this.ul.querySelectorAll('li.option'), function (li) {
            var a = li.firstElementChild, sel = items.indexOf(li.getAttribute('data-value')) >= 0;
            li.classList.toggle('selected', sel);
            if (!a) { return; }
            a.classList.toggle('selected', sel);
            if (multiple) { a.setAttribute('aria-selected', sel ? 'true' : 'false'); }
            else if (sel) { a.setAttribute('aria-selected', 'true'); }
            else { a.removeAttribute('aria-selected'); }
        });
    };

    BsPicker.prototype.decorateActive = function () {
        var act = this.ts.activeOption, prev = this.prevActive;
        if (prev && prev !== act) {
            prev.classList.remove('active');
            if (prev.firstElementChild) { prev.firstElementChild.classList.remove('active'); }
        }
        this.control.removeAttribute('aria-activedescendant');
        if (act) {
            act.removeAttribute('aria-selected');
            act.classList.add('active');
            var a = act.firstElementChild;
            if (a) {
                a.classList.add('active');
                var opts = this.ul.querySelectorAll('li.option');
                a.setAttribute('aria-setsize', String(opts.length));
                a.setAttribute('aria-posinset', String(Array.prototype.indexOf.call(opts, act) + 1));
                if (this.search) { this.search.setAttribute('aria-activedescendant', a.id); }
            }
            // the multiple select's chosen state is the <a>'s aria-selected; Tom Select's own is dropped
            this.decorateSelection();
        } else if (this.search) {
            this.search.removeAttribute('aria-activedescendant');
        }
        this.prevActive = act;
    };

    BsPicker.prototype.selectable = function () {
        return Array.prototype.filter.call(this.ul.querySelectorAll('li.option'), function (li) { return !li.classList.contains('disabled'); });
    };

    BsPicker.prototype.open = function () {
        var ts = this.ts;
        if (this.select.disabled || ts.isOpen) { return; }
        this.$select.trigger('show' + EVENT_KEY);
        ts.refreshOptions(false);
        ts.open();
        if (!this.search) { this.inner.focus(); }
        this.scrollToSelected();
    };
    BsPicker.prototype.close = function () {
        if (!this.ts.isOpen) { return; }
        this.$select.trigger('hide' + EVENT_KEY);
        this.ts.close();
    };
    BsPicker.prototype.toggle = function () {
        if (this.select.disabled) { return; }
        if (this.ts.isOpen) { this.close(); this.control.focus(); } else { this.open(); }
    };

    // a click (or Enter) on an option, as bootstrap-select's handler did it
    BsPicker.prototype.choose = function (evt, li, retainActive) {
        var o = this.options, el = this.select;
        if (!li || el.disabled || li.classList.contains('disabled')) { return; }
        var value = li.getAttribute('data-value'), option = null;
        each(el.options, function (op) { if (!option && !isTitleOption(op) && op.value === value) { option = op; } });
        if (!option) { return; }
        var prevValue = getSelectValues(el), prevIndex = el.selectedIndex, prevOption = el.options[prevIndex];
        if (!this.multiple) {
            if (prevOption) { prevOption.selected = false; }
            option.selected = true;
        } else {
            option.selected = !option.selected;
            if (o.maxOptions !== false && o.maxOptions !== null && option.selected) {
                var count = Array.prototype.filter.call(el.options, function (op) { return op.selected && !isTitleOption(op); }).length;
                if (count > o.maxOptions) { option.selected = false; }
            }
        }
        this.syncItems();
        if (!retainActive) { this.ts.clearActiveOption(); }
        this.decorateSelection();
        if (!this.multiple || o.maxOptions === 1) { this.control.focus(); }
        else if (this.search) { this.search.focus(); }
        else { this.inner.focus(); }
        if (this.multiple || prevIndex !== el.selectedIndex) {
            this.changedArguments = [option.index, option.selected, prevValue];
            el.dispatchEvent(new Event('change', {bubbles: true}));
        }
        if (!this.multiple || o.maxOptions === 1) { this.close(); }
    };

    BsPicker.prototype.changeAll = function (status) {
        var el = this.select, prev = getSelectValues(el), changed = false;
        if (!this.multiple) { return; }
        each(el.options, function (op) {
            if (isTitleOption(op) || op.disabled || (op.parentNode.tagName === 'OPTGROUP' && op.parentNode.disabled)) { return; }
            if (op.selected !== status) { op.selected = status; changed = true; }
        });
        this.syncItems();
        this.decorateSelection();
        if (changed) {
            this.changedArguments = [null, null, prev];
            el.dispatchEvent(new Event('change', {bubbles: true}));
        }
    };

    // bootstrap-select's keydown, on the control, the search box and the list
    BsPicker.prototype.keydown = function (e) {
        var self = this, o = this.options, ts = this.ts, which = e.which || e.keyCode, target = e.target;
        if (which >= 112 && which <= 123) { return true; }
        var isToggle = target === this.control;
        var downOnTab = which === KEY.TAB && !isToggle && !o.selectOnTab;
        var isArrow = which === KEY.UP || which === KEY.DOWN || downOnTab;
        var isActive = ts.isOpen;
        if (!isActive && (isArrow || (which >= 48 && which <= 57) || (which >= 96 && which <= 105) || (which >= 65 && which <= 90))) {
            this.open();
            if (o.liveSearch) { this.search.focus(); return true; }
            isActive = ts.isOpen;
        }
        if (which === KEY.ESC && isActive) {
            e.preventDefault();
            this.close();
            this.control.focus();
        }
        if (isArrow) {
            var items = this.selectable();
            if (!items.length) { return true; }
            var idx = items.indexOf(ts.activeOption);
            if (which === KEY.UP) {
                if (idx !== -1) { idx--; }
                if (idx < 0) { idx += items.length; }
            } else {
                idx++;
                if (idx >= items.length) { idx = 0; }
            }
            e.preventDefault();
            ts.setActiveOption(items[idx]);
            if (o.liveSearch) { this.search.focus(); } else { target.focus(); }
        } else if ((target.tagName !== 'INPUT' && which !== KEY.TAB && which !== KEY.ESC) || (which === KEY.SPACE && this.keyHistory)) {
            e.preventDefault();
            this.keyHistory += KEY_CHARS[which] === undefined ? '' : KEY_CHARS[which];
            clearTimeout(this.keyTimer);
            this.keyTimer = setTimeout(function () { self.keyHistory = ''; }, 800);
            var hist = this.keyHistory;
            if (/^(.)\1+$/.test(hist)) { hist = hist.charAt(0); }
            var matches = this.selectable().filter(function (li) {
                var t = li.querySelector('.text');
                return hist && t && t.textContent.toUpperCase().indexOf(hist) === 0;
            });
            if (matches.length) {
                var m = 0;
                if (hist.length === 1) {
                    m = matches.indexOf(ts.activeOption);
                    m = (m === -1 || m === matches.length - 1) ? 0 : m + 1;
                }
                ts.setActiveOption(matches[m]);
                target.focus();
            }
        }
        if (isActive && ((which === KEY.SPACE && !this.keyHistory) || which === KEY.ENTER || (which === KEY.TAB && o.selectOnTab))) {
            if (which !== KEY.SPACE) { e.preventDefault(); }
            if (!o.liveSearch || which !== KEY.SPACE) {
                if (ts.activeOption) { this.keepActive = this.multiple; this.choose(e, ts.activeOption, true); this.keepActive = false; }
                if (ts.isOpen) { target.focus(); }
                if (!o.liveSearch) { e.preventDefault(); }
            }
        }
        return true;
    };

    // bootstrap-select's liHeight(): the heights it sized the menu with, measured once (again on 'refresh') on a copy
    // of the menu at the end of <body>, as integers
    BsPicker.prototype.measure = function (refresh) {
        if (this.sizeInfo && !refresh) { return; }
        var mk = function (tag, cls) { var e = document.createElement(tag); if (cls) { e.className = cls; } return e; };
        var newElement = mk('div', this.wrapper.className + ' show'), menu = mk('div', 'dropdown-menu show'), menuInner = mk('div', 'inner show');
        var ul = mk('ul', 'dropdown-menu inner show'), divider = mk('li', 'dropdown-divider'), header = mk('li', 'dropdown-header');
        var text = mk('span', 'text');
        text.appendChild(document.createTextNode('\u200b'));
        var first = this.ul.querySelector('li.option'), li;
        if (first) { li = first.cloneNode(true); li.classList.remove('active', 'selected'); }
        else {
            li = mk('li');
            var firstOption = this.select.querySelector('option');
            var a = mk('a', 'dropdown-item ' + (firstOption ? firstOption.className : ''));
            a.appendChild(text.cloneNode(true));
            li.appendChild(a);
        }
        header.appendChild(text.cloneNode(true));
        newElement.style.width = '0';
        ul.appendChild(li);
        ul.appendChild(divider);
        ul.appendChild(header);
        var search = null, actions = null;
        if (this.options.liveSearch) {
            search = mk('div', 'bs-searchbox');
            search.appendChild(mk('input', 'form-control'));
            menu.appendChild(search);
        }
        var realActions = this.menu.querySelector(':scope > .bs-actionsbox');
        if (realActions) { actions = realActions.cloneNode(true); menu.appendChild(actions); }
        menuInner.appendChild(ul);
        menu.appendChild(menuInner);
        newElement.appendChild(menu);
        document.body.appendChild(newElement);
        var cs = getComputedStyle(menu), int = function (v) { return parseInt(v, 10) || 0; };
        var menuPaddingVert = int(cs.paddingTop) + int(cs.paddingBottom) + int(cs.borderTopWidth) + int(cs.borderBottomWidth);
        this.sizeInfo = {
            liHeight: li.offsetHeight,
            dropdownHeaderHeight: header.offsetHeight,
            searchHeight: search ? search.offsetHeight : 0,
            actionsHeight: actions ? actions.offsetHeight : 0,
            dividerHeight: $(divider).outerHeight(true),
            menuPaddingVert: menuPaddingVert,
            menuExtrasVert: menuPaddingVert + int(cs.marginTop) + int(cs.marginBottom) + 2,
            selectHeight: this.wrapper.offsetHeight
        };
        document.body.removeChild(newElement);
    };

    // the menu's height and side, as bootstrap-select's setMenuSize() set them, then its place as Popper set it
    BsPicker.prototype.position = function () {
        var o = this.options, menu = this.menu, inner = this.inner, control = this.control;
        this.measure(false);
        var si = this.sizeInfo;
        var winH = document.documentElement.clientHeight;
        var selectOffsetTop = this.wrapper.getBoundingClientRect().top;
        var selectOffsetBot = winH - selectOffsetTop - si.selectHeight;
        // bootstrap-select's current view: every <li> but the no-results line
        var elements = Array.prototype.filter.call(this.ul.children, function (li) { return !li.classList.contains('no-results'); });
        var count = elements.length;
        var isSearching = !!(this.search && this.search.value) && !(this.ajax && this.ajax.active);
        if (o.dropupAuto) {
            var estimate = si.liHeight * count + si.menuPaddingVert;
            var dropup = selectOffsetTop - selectOffsetBot > si.menuExtrasVert && estimate + si.menuExtrasVert + 50 > selectOffsetBot;
            if (isSearching && this.dropup !== undefined) { dropup = this.dropup; }
            this.wrapper.classList.toggle('dropup', dropup);
            this.dropup = dropup;
        }
        var maxHeight, minHeight, menuInnerHeight, menuInnerMinHeight;
        if (o.size === 'auto') {
            var _min = count > 3 ? si.liHeight * 3 + si.menuExtrasVert - 2 : 0;
            var menuHeight = selectOffsetBot - si.menuExtrasVert;
            minHeight = _min + si.searchHeight + si.actionsHeight;
            menuInnerMinHeight = Math.max(_min - si.menuPaddingVert, 0);
            if (this.wrapper.classList.contains('dropup')) { menuHeight = selectOffsetTop - si.menuExtrasVert; }
            maxHeight = menuHeight;
            menuInnerHeight = menuHeight - si.searchHeight - si.actionsHeight - si.menuPaddingVert;
        } else if (o.size && o.size !== 'auto' && count > o.size) {
            var divLength = 0;
            for (var i = 0; i < o.size; i++) { if (elements[i] && elements[i].classList.contains('dropdown-divider')) { divLength++; } }
            var mh = si.liHeight * o.size + divLength * si.dividerHeight + si.menuPaddingVert;
            menuInnerHeight = mh - si.menuPaddingVert;
            maxHeight = mh + si.searchHeight + si.actionsHeight;
            minHeight = menuInnerMinHeight = '';
        }
        // jQuery's .css() with a value it could not use ('undefinedpx', 'px') left the old one in place
        var set = function (el, prop, v) { if (typeof v === 'number' && isFinite(v)) { el.style[prop] = v + 'px'; } };
        set(menu, 'maxHeight', maxHeight);
        menu.style.overflow = 'hidden';
        set(menu, 'minHeight', minHeight);
        set(inner, 'maxHeight', menuInnerHeight);
        inner.style.overflowY = 'auto';
        set(inner, 'minHeight', menuInnerMinHeight);
        if (typeof menuInnerHeight === 'number' && isFinite(menuInnerHeight)) { this.menuInnerHeight = Math.max(menuInnerHeight, 1); }
        placeMenu(this.wrapper, control, menu, this.wrapper.classList.contains('dropup'));
    };

    // bootstrap-select's createView() on opening: a single picker's list scrolled to put its choice mid-list
    BsPicker.prototype.scrollToSelected = function () {
        var si = this.sizeInfo, ts = this.ts, top = 0;
        if (!this.multiple && si && ts.items.length) {
            var sel = ts.getOption(ts.items[0]), pos = 0, found = 0;
            Array.prototype.some.call(this.ul.children, function (li) {
                if (li.classList.contains('no-results')) { return false; }
                pos += li.classList.contains('dropdown-divider') ? si.dividerHeight
                     : (li.classList.contains('dropdown-header') ? si.dropdownHeaderHeight : si.liHeight);
                if (li === sel) { found = pos; return true; }
                return false;
            });
            if (found) { top = found - ((this.menuInnerHeight || 1) + si.liHeight) / 2; }
        }
        this.inner.scrollTop = top;
    };

    BsPicker.prototype.val = function (value) {
        if (value === undefined) { return this.$select.val(); }
        var prev = getSelectValues(this.select);
        this.changedArguments = [null, null, prev];
        this.$select.val(value).trigger('changed' + EVENT_KEY, this.changedArguments);
        if (this.wrapper.classList.contains('show')) { this.pull(); } else { this.syncItems(); this.ts.refreshOptions(false); }
        this.render();
        this.changedArguments = null;
        return this.$select;
    };
    BsPicker.prototype.refresh = function () {
        this.options = $.extend({}, this.options, this.$select.data());
        delete this.options.selectpicker;
        this.pull();
        this.setStyle();
        this.setWidth();
        this.measure(true);
        this.position();
        this.$select.trigger('refreshed' + EVENT_KEY);
    };
    // bootstrap-select's destroy: the picker goes, the <select> stays as it is now (its options and choice), without the
    // title option and the `selectpicker` class
    BsPicker.prototype.destroy = function () {
        var el = this.select;
        this.wrapper.parentNode.insertBefore(el, this.wrapper);
        teardown(this.ts);
        document.removeEventListener('click', this.onDocClick);
        document.removeEventListener('keyup', this.onDocClick);
        el.removeEventListener('focus', this.onSelectFocus);
        el.classList.remove('bs-select-hidden', 'selectpicker');
        if (this.titleOption && this.titleOption.parentNode) { this.titleOption.parentNode.removeChild(this.titleOption); }
        this.$select.off(EVENT_KEY).removeData('selectpicker');
    };
    BsPicker.prototype.mobile = function () {};
    BsPicker.prototype.setSize = function () { if (this.ts.isOpen) { this.position(); } };
    BsPicker.prototype.selectAll = function () { this.changeAll(true); };
    BsPicker.prototype.deselectAll = function () { this.changeAll(false); };
    BsPicker.prototype.toggleMenu = function () { this.toggle(); };
    BsPicker.prototype.show = function () { this.wrapper.style.display = ''; };
    BsPicker.prototype.hide = function () { this.wrapper.style.display = 'none'; };

    $.fn.selectpicker = function (option) {
        var args = Array.prototype.slice.call(arguments, 1), ret;
        var chain = this.each(function () {
            if (this.tagName !== 'SELECT') { return; }
            var $this = $(this), inst = $this.data('selectpicker');
            if (!inst) {
                var dataAttributes = $this.data();
                delete dataAttributes.selectpicker;
                var opts = $.extend({}, BS_DEFAULTS, $.fn.selectpicker.defaults || {}, dataAttributes, typeof option === 'object' ? option : {});
                inst = new BsPicker(this, opts);
            } else if (option && typeof option === 'object') {
                for (var k in option) { if (Object.prototype.hasOwnProperty.call(option, k)) { inst.options[k] = option[k]; } }
            }
            if (typeof option === 'string') {
                if (typeof inst[option] !== 'function') { throw new Error('Unknown method: ' + option); }
                var r = inst[option].apply(inst, args);
                if (r !== undefined && r !== inst.$select) { ret = r; }
            }
        });
        return ret !== undefined ? ret : chain;
    };
    $.fn.selectpicker.Constructor = {VERSION: '1.13.18-iris', DEFAULTS: BS_DEFAULTS};

    // bootstrap-select's data API: every .selectpicker in the page at load, its data attributes as options
    $(window).on('load' + EVENT_KEY + '.data-api', function () {
        $('.selectpicker').each(function () { if (this.tagName === 'SELECT') { $(this).selectpicker(); } });
    });
    // focus inside a picker is not a dialog losing focus
    $(document).on('focusin.modal', '.bootstrap-select .dropdown-toggle, .bootstrap-select [role="listbox"], .bootstrap-select .bs-searchbox input', function (e) {
        e.stopPropagation();
    });

    // ------------------------------------------------------------------ ajax-bootstrap-select

    var AJAX_LOCALE = {currentlySelected: 'Currently Selected', emptyTitle: 'Select and begin typing', errorText: 'Unable to retrieve results',
                       searchPlaceholder: 'Search...', statusInitialized: 'Start typing a search query', statusNoResults: 'No Results',
                       statusSearching: 'Searching...', statusTooShort: 'Please enter more characters'};
    var AJAX_DEFAULTS = {
        ajax: {url: null, type: 'POST', dataType: 'json', data: {q: '{{{q}}}'}},
        minLength: 0,
        bindEvent: 'keyup',
        cache: true,
        clearOnEmpty: true,
        clearOnError: true,
        emptyRequest: false,
        ignoredKeys: {9: 'tab', 16: 'shift', 17: 'ctrl', 18: 'alt', 27: 'esc', 37: 'left', 39: 'right', 38: 'up', 40: 'down', 91: 'meta'},
        locale: null,
        preprocessData: function () {},
        preserveSelected: true,
        preserveSelectedPosition: 'after',
        processData: function () {},
        requestDelay: 300,
        restoreOnError: false
    };

    function replaceValue(obj, needle, value) {
        $.each(obj, function (k, v) {
            if (Array.isArray(v) || $.isPlainObject(v)) { replaceValue(v, needle, value); }
            else if (v === needle) { obj[k] = value; }
        });
    }

    // the case switcher and the alerts merge picker: the search box asks the server; its answer replaces the options
    function AjaxSearch(picker, options) {
        var self = this, el = picker.select;
        this.picker = picker;
        this.o = $.extend(true, {}, AJAX_DEFAULTS, options || {});
        var data = picker.$select.data();
        if (data.searchUrl) { this.o.ajax.url = data.searchUrl; }
        this.locale = $.extend({}, AJAX_LOCALE, this.o.locale || {});
        this.active = false;
        this.lastRequest = false;
        this.previousQuery = '';
        this.query = '';
        this.request = false;
        this.timer = null;
        // the list: its status line, cache, title bookkeeping
        this.status = document.createElement('div');
        this.status.className = 'status';
        this.status.style.display = 'none';
        picker.menu.appendChild(this.status);
        var init = this.t('statusInitialized');
        if (init && init.length) { this.setStatus(init); }
        this.cache = {};
        this.selected = [];
        this.title = null;
        this.selectedTextFormat = picker.options.selectedTextFormat;
        // the options as the search's first answer ('' - what a cleared search shows again); `selected` is the attribute
        // (jQuery's attr('selected'), as the plugin read it)
        var initial = [];
        each(el.querySelectorAll('option'), function (op) {
            initial.push({value: op.getAttribute('value'), text: op.textContent, 'class': op.getAttribute('class') || '',
                          data: $(op).data() || {}, preserved: self.o.preserveSelected, selected: op.hasAttribute('selected')});
        });
        this.cacheSet('', initial);
        if (this.o.preserveSelected) {
            this.selected = initial;
            picker.$select.on('change.abs.preserveSelected', function () {
                var sel = Array.prototype.filter.call(el.options, function (op) { return op.selected; });
                if (!picker.multiple) { sel = sel.slice(-1); }
                self.selected = sel.map(function (op) {
                    return {value: op.getAttribute('value'), text: op.textContent, 'class': op.getAttribute('class') || '',
                            data: $(op).data() || {}, preserved: true, selected: true};
                });
                self.replaceOptions(self.cacheGet(self.query));
            });
        }
        this.refreshList();
        setTimeout(function () { self.init(); }, 500);
    }
    AjaxSearch.prototype.t = function (k) { return Object.prototype.hasOwnProperty.call(this.locale, k) ? this.locale[k] : k; };
    AjaxSearch.prototype.cacheGet = function (k, d) { return this.cache[k] || d; };
    AjaxSearch.prototype.cacheSet = function (k, v) { this.cache[k] = v; };
    AjaxSearch.prototype.setStatus = function (s) {
        s = s || '';
        this.status.textContent = s;
        this.status.style.display = s.length ? '' : 'none';
    };
    // the search box asks the server from now on: bootstrap-select's own filtering stops
    AjaxSearch.prototype.init = function () {
        var self = this, p = this.picker;
        if (!p.search) { return; }
        this.active = true;
        p.search.setAttribute('placeholder', this.t('searchPlaceholder'));
        p.search.addEventListener(this.o.bindEvent, function (e) { self.onKey(e); });
        if (p.ts.isOpen) { p.ts.refreshOptions(false); }
    };
    AjaxSearch.prototype.onKey = function (e) {
        var self = this, o = this.o, query = this.picker.search.value;
        if (!o.cache) { o.ignoredKeys[13] = 'enter'; }
        if (o.ignoredKeys[e.keyCode]) { return; }
        clearTimeout(this.timer);
        if (!query.length) {
            if (o.clearOnEmpty) { this.destroyList(); }
            if (!o.emptyRequest) { return; }
        }
        if (query.length < o.minLength) { this.setStatus(this.t('statusTooShort')); return; }
        this.previousQuery = this.query;
        this.query = query;
        if (o.cache && e.keyCode !== 13) {
            var cache = this.cacheGet(this.query);
            if (cache) {
                this.setStatus(!cache.length ? this.t('statusNoResults') : '');
                this.replaceOptions(cache);
                return;
            }
        }
        this.timer = setTimeout(function () { self.send(); }, o.requestDelay || 300);
    };
    AjaxSearch.prototype.send = function () {
        var self = this, o = this.o;
        if (this.lastRequest && this.lastRequest.jqXHR && typeof this.lastRequest.jqXHR.abort === 'function') { this.lastRequest.jqXHR.abort(); }
        var req = {};
        var a = $.extend(true, {}, o.ajax);
        var user = {beforeSend: a.beforeSend, success: a.success, error: a.error, complete: a.complete};
        if (typeof a.data === 'function') { a.data = a.data.apply(req) || {q: '{{{q}}}'}; }
        replaceValue(a.data, '{{{q}}}', this.query);
        if (typeof a.url === 'function') { a.url = a.url.apply(req); }
        a.beforeSend = function () {
            self.destroyList();
            self.setStatus(self.t('statusSearching'));
            if (user.beforeSend) { user.beforeSend.apply(req, arguments); }
        };
        a.success = function (data) {
            if (!Array.isArray(data) && !$.isPlainObject(data)) { self.destroyList(); }
            else { self.replaceOptions(self.process(data, req)); }
            if (user.success) { user.success.apply(req, arguments); }
        };
        a.error = function (jqXHR, status) {
            if (status !== 'abort') {
                self.cacheSet(self.query);
                if (o.clearOnError) { self.destroyList(); }
                self.setStatus(self.t('errorText'));
                if (o.restoreOnError) { self.restore(); self.setStatus(); }
            }
            if (user.error) { user.error.apply(req, arguments); }
        };
        a.complete = function (jqXHR, status) {
            if (status !== 'abort') {
                var cache = self.cacheGet(self.query);
                var done = false;
                if (cache) {
                    if (cache.length) { self.setStatus(); }
                    else { self.destroyList(); self.setStatus(self.t('statusNoResults')); done = true; }
                }
                if (!done) { self.refreshList(true); }
            }
            if (user.complete) { user.complete.apply(req, arguments); }
        };
        req.jqXHR = $.ajax(a);
        this.request = req;
        req.jqXHR.always(function () { self.lastRequest = self.request; self.request = false; });
    };
    AjaxSearch.prototype.process = function (data, req) {
        var o = this.o, pre = data, seen = [], out = [];
        if (typeof o.preprocessData === 'function') {
            var r = o.preprocessData.apply(req, [pre]);
            if (r !== undefined && r !== null && r !== false) { pre = r; }
        }
        if (!Array.isArray(pre)) { return false; }
        pre.forEach(function (item) {
            if (!$.isPlainObject(item)) { return; }
            if (Object.prototype.hasOwnProperty.call(item, 'divider') || (item.data && $.isPlainObject(item.data) && item.data.divider)) { out.push({divider: true}); return; }
            if (!Object.prototype.hasOwnProperty.call(item, 'value') || seen.indexOf(item.value + '') !== -1) { return; }
            seen.push(item.value + '');
            out.push($.extend({text: item.value, 'class': '', data: {}, disabled: false, selected: false}, item));
        });
        if (typeof o.processData === 'function') {
            var r2 = o.processData.apply(req, [out]);
            if (r2 !== undefined && r2 !== null && r2 !== false) {
                if (Array.isArray(r2)) { out = r2; } else { return false; }
            }
        }
        this.cacheSet(this.query, out);
        return out;
    };
    // the options built as ajax-bootstrap-select built them (the preserved choices in a "Currently Selected" group). It
    // wrote them as HTML, so only `selected` attributes carried over: they are built outside any <select> here, where
    // no option is chosen for them
    AjaxSearch.prototype.build = function (data) {
        var frag = document.createDocumentFragment(), preserved = document.createElement('optgroup');
        preserved.setAttribute('label', this.t('currentlySelected'));
        data.forEach(function (item) {
            var op = document.createElement('option');
            (item.preserved ? preserved : frag).appendChild(op);
            if (Object.prototype.hasOwnProperty.call(item, 'divider')) { op.setAttribute('data-divider', 'true'); return; }
            op.setAttribute('value', item.value);
            op.textContent = item.text;
            op.setAttribute('title', item.text);
            if (item['class'] && item['class'].length) { op.setAttribute('class', item['class']); }
            if (item.disabled) { op.setAttribute('disabled', 'disabled'); }
            if (item.selected) { op.setAttribute('selected', 'selected'); }
            $.each(item.data || {}, function (k, v) { op.setAttribute('data-' + k, v); });
        });
        if (preserved.querySelector('option')) {
            if (this.o.preserveSelectedPosition === 'before') { frag.insertBefore(preserved, frag.firstChild); } else { frag.appendChild(preserved); }
        }
        return frag;
    };
    AjaxSearch.prototype.replaceOptions = function (data) {
        var el = this.picker.select;
        data = data || [];
        if (this.selected && this.selected.length) {
            var seen = [], merged = [];
            [].concat(this.selected, data).forEach(function (item) {
                if (Object.prototype.hasOwnProperty.call(item, 'value') && seen.indexOf(item.value + '') === -1) { seen.push(item.value + ''); merged.push(item); }
            });
            data = merged;
        }
        var frag = data.length ? this.build(data) : null;
        while (el.firstChild) { el.removeChild(el.firstChild); }
        if (frag) { el.appendChild(frag); }
        this.refreshList();
    };
    AjaxSearch.prototype.destroyList = function () {
        this.replaceOptions();
        this.setStatus();
    };
    AjaxSearch.prototype.restore = function () {
        var cache = this.cacheGet(this.previousQuery);
        if (cache) { this.replaceOptions(cache); }
        return false;
    };
    AjaxSearch.prototype.refreshList = function (triggerChange) {
        var p = this.picker, el = p.select;
        p.menu.style.minHeight = '0px';
        p.inner.style.minHeight = '0px';
        var emptyTitle = this.t('emptyTitle');
        if (!el.querySelectorAll('option').length && emptyTitle && emptyTitle.length) {
            this.setTitle(emptyTitle);
        } else if (this.title || (this.selectedTextFormat !== 'static' && this.selectedTextFormat !== p.options.selectedTextFormat)) {
            this.restoreTitle();
        }
        // bootstrap-select's refresh (the search text kept)
        var q = p.search ? p.search.value : '';
        p.refresh();
        if (p.search && p.search.value !== q) { p.search.value = q; }
        if (triggerChange) { p.$select.trigger('change.$'); }
    };
    AjaxSearch.prototype.setTitle = function (title) {
        if (this.request) { return; }
        this.title = this.picker.$select.attr('title');
        this.picker.options.selectedTextFormat = 'static';
        this.picker.$select.attr('title', title);
    };
    AjaxSearch.prototype.restoreTitle = function () {
        if (this.request) { return; }
        this.picker.options.selectedTextFormat = this.selectedTextFormat;
        if (this.title) { this.picker.$select.attr('title', this.title); } else { this.picker.$select.removeAttr('title'); }
        this.title = null;
    };

    $.fn.ajaxSelectPicker = function (options) {
        return this.each(function () {
            var $this = $(this), inst = $this.data('selectpicker');
            if ($this.data('AjaxBootstrapSelect') || !inst) { return; }
            inst.ajax = new AjaxSearch(inst, options);
            $this.data('AjaxBootstrapSelect', inst.ajax);
        });
    };
    $.fn.ajaxSelectPicker.defaults = AJAX_DEFAULTS;
    $.fn.ajaxSelectPicker.locale = {'en-US': AJAX_LOCALE, en: AJAX_LOCALE};

    // ------------------------------------------------------------------ bootstrap-multiselect

    var MS_DEFAULTS = {
        buttonWidth: 'auto',
        nonSelectedText: 'None selected',
        nSelectedText: 'selected',
        allSelectedText: 'All selected',
        numberDisplayed: 3,
        delimiterText: ', ',
        includeSelectAllOption: false,
        selectAllText: ' Select all',
        selectAllValue: 'multiselect-all',
        selectAllNumber: true,
        enableFiltering: false,
        enableCaseInsensitiveFiltering: false,
        enableFullValueFiltering: false,
        filterPlaceholder: 'Search',
        filterBehavior: 'text',
        widthSynchronizationMode: 'never',
        buttonTextAlignment: 'center',
        buttonClass: 'custom-select',
        inheritClass: false,
        disabledText: '',
        selectedClass: 'active',
        disableIfEmpty: false,
        onChange: function () {},
        onDropdownShow: function () {},
        onDropdownHide: function () {},
        onDropdownShown: function () {},
        onDropdownHidden: function () {},
        onSelectAll: function () {},
        onDeselectAll: function () {}
    };

    function msLabel(op) { return op.hasAttribute('label') ? op.getAttribute('label') : op.textContent; }

    function MsPicker(select, options) {
        this.select = select;
        this.$select = $(select);
        this.o = options;
        this.multiple = select.multiple;
        this.noActiveOption = true;
        this.query = '';
        this.searchTimer = null;
        this.init();
    }

    MsPicker.prototype.optionData = function () {
        var out = [], order = 0;
        each(this.select.querySelectorAll('option'), function (op) {
            if (op.value === MS_DEFAULTS.selectAllValue) { return; }
            out.push({value: op.value, text: op.getAttribute('label') || op.textContent, title: op.title || msLabel(op),
                      disabled: op.disabled, cls: op.getAttribute('class') || '', $order: ++order});
        });
        return out;
    };

    MsPicker.prototype.init = function () {
        var self = this, o = this.o, el = this.select;
        var tabindex = el.getAttribute('tabindex');
        var native = document.createElement('span');
        native.className = 'multiselect-native-select';
        el.parentNode.insertBefore(native, el);
        native.appendChild(el);
        this.native = native;
        this.ts = new TomSelect(el, {
            plugins: ['iris_compat'],
            options: this.optionData(),
            items: [],
            maxOptions: null,
            maxItems: this.multiple ? null : 1,
            hideSelected: false,
            closeAfterSelect: false,
            allowEmptyOption: true,
            openOnFocus: false,
            create: false,
            highlight: false,
            searchField: ['text'],
            sortField: [{field: '$order'}],
            score: function () { return function () { return 1; }; },
            controlInput: null,
            placeholder: '',
            wrapperClass: 'ts-wrapper',
            controlClass: 'multiselect dropdown-toggle',
            dropdownClass: 'multiselect-container dropdown-menu',
            dropdownContentClass: 'iris-multiselect-items',
            itemClass: 'item',
            optionClass: 'option',
            render: {
                // multiselect's markup, built as elements (text as text)
                option: function (d) {
                    var b = make('button', 'multiselect-option dropdown-item' + (d.cls ? ' ' + d.cls : ''));
                    b.setAttribute('type', 'button');
                    b.setAttribute('title', d.title);
                    var check = make('span', 'form-check'), input = make('input', 'form-check-input'), label = make('label', 'form-check-label');
                    input.setAttribute('type', self.multiple ? 'checkbox' : 'radio');
                    input.setAttribute('value', d.value);
                    label.textContent = d.text;
                    check.appendChild(input);
                    check.appendChild(label);
                    b.appendChild(check);
                    return b;
                },
                item: function () { return make('div', 'item'); },
                no_results: function () { return null; },
                loading: function () { return null; },
                not_loading: function () { return null; }
            }
        });
        var ts = this.ts;
        ts.irisCompat = this;
        this.wrapper = ts.wrapper;
        this.control = ts.control;
        this.menu = ts.dropdown;
        this.inner = ts.dropdown_content;
        // the wrapper is multiselect's button container, after the <select> inside the native-select span
        this.wrapper.className = 'btn-group';
        this.wrapper.style.width = '';
        this.wrapper.style.minWidth = '';
        this.wrapper.style.maxWidth = '';
        native.appendChild(this.wrapper);
        el.classList.remove('ts-hidden-accessible', 'tomselected');
        el.tabIndex = -1;
        if (tabindex === null) { el.removeAttribute('tabindex'); } else { el.setAttribute('tabindex', tabindex); }
        this.menu.className = 'multiselect-container dropdown-menu';
        this.inner.style.display = 'contents';
        this.inner.removeAttribute('role');
        this.inner.removeAttribute('tabindex');
        // the control: multiselect's button
        var c = this.control;
        c.className = 'multiselect dropdown-toggle ' + o.buttonClass
                    + (o.inheritClass && el.getAttribute('class') ? ' ' + el.getAttribute('class') : '')
                    + ({left: ' text-left', center: ' text-center', right: ' text-right'}[o.buttonTextAlignment] || '');
        var txt = document.createElement('span');
        txt.className = 'multiselect-selected-text';
        c.insertBefore(txt, c.firstChild);
        this.text = txt;
        ['role', 'aria-haspopup', 'aria-controls', 'aria-activedescendant', 'aria-labelledby'].forEach(function (a) { c.removeAttribute(a); });
        c.setAttribute('aria-expanded', 'false');
        ts.tabIndex = tabindex === null ? 0 : parseInt(tabindex, 10) || 0;
        c.setAttribute('tabindex', String(ts.tabIndex));
        if (o.buttonWidth && o.buttonWidth !== 'auto') {
            c.style.width = '100%';
            this.wrapper.style.width = typeof o.buttonWidth === 'number' ? o.buttonWidth + 'px' : String(o.buttonWidth);
        }
        if (o.widthSynchronizationMode !== 'never') { this.menu.style.overflowX = 'hidden'; }
        if (o.maxHeight) { this.menu.style.maxHeight = o.maxHeight + 'px'; this.menu.style.overflowY = 'auto'; this.menu.style.overflowX = 'hidden'; }
        // the filter and "Select all", before the options
        if (o.enableFiltering || o.enableCaseInsensitiveFiltering) {
            var f = document.createElement('div');
            f.className = 'multiselect-filter d-flex align-items-center';
            f.innerHTML = '<i class="fas fa-sm fa-search text-muted"></i><input type="search" class="multiselect-search form-control">';
            this.filter = f.querySelector('input');
            this.filter.setAttribute('placeholder', o.filterPlaceholder);
            this.menu.insertBefore(f, this.menu.firstChild);
            f.addEventListener('click', function (e) { e.stopPropagation(); });
            var onFilter = function (e) {
                if ((e.which || e.keyCode) === KEY.ENTER) { e.preventDefault(); }
                clearTimeout(self.searchTimer);
                self.searchTimer = setTimeout(function () { self.applyFilter(); }, 300);
            };
            this.filter.addEventListener('input', onFilter);
            this.filter.addEventListener('keydown', onFilter);
        }
        if (o.includeSelectAllOption && this.multiple) {
            var all = document.createElement('button');
            all.type = 'button';
            all.className = 'dropdown-item multiselect-all';
            all.title = o.selectAllText;
            all.innerHTML = '<span class="form-check"><input class="form-check-input" type="checkbox"><label class="form-check-label font-weight-bold"></label></span>';
            all.querySelector('input').value = o.selectAllValue;
            all.querySelector('label').textContent = o.selectAllText;
            this.menu.insertBefore(all, this.inner);
            this.selectAllEl = all;
        }
        // clicks: an option (or "Select all") toggles; multiselect's menu stopped every click, so none closes it - but a
        // single select's new choice does
        this.menu.addEventListener('click', function (e) {
            var t = e.target;
            e.stopPropagation();
            if (self.filter && contains(self.filter.parentNode, t)) { return; }
            var item = t.closest('.multiselect-option, .multiselect-all');
            if (!item) { return; }
            e.preventDefault();
            if (item.classList.contains('disabled') || el.disabled) { return; }
            var changed = item === self.selectAllEl ? self.toggleAll() : self.toggleOption(item);
            if (changed && !self.multiple) { self.close(); }
            if (document.activeElement === t && t !== item) { t.blur(); }
        }, true);
        // a mouse press focuses what it pressed (the items are <button>s, the filter an input): Tom Select's own
        // handler, which would prevent that, does not see it
        this.menu.addEventListener('mousedown', function (e) { e.stopPropagation(); });
        outsideClick(this);
        // keys, as Bootstrap's dropdown and multiselect's container handled them
        this.menu.addEventListener('keydown', function (e) { self.keydown(e); });
        ts.on('dropdown_open', function () {
            self.wrapper.classList.add('show');
            self.menu.classList.add('show');
            c.setAttribute('aria-expanded', 'true');
            self.position();
        });
        ts.on('dropdown_close', function () {
            self.wrapper.classList.remove('show');
            self.menu.classList.remove('show');
            c.setAttribute('aria-expanded', 'false');
        });
        this.syncItems();
        ts.refreshOptions(false);
        if (el.disabled) { this.disable(); } else { this.enable(); }
        this.updateButtonText();
        this.$select.data('multiselect', this);
    };

    MsPicker.prototype.syncItems = function () {
        var vals = [];
        each(this.select.options, function (op) { if (op.selected) { vals.push(op.value); } });
        this.ts.items = this.multiple ? vals : vals.slice(0, 1);
        this.ts.refreshState();
    };

    MsPicker.prototype.afterRender = function () {
        this.ts.clearActiveOption();
        this.decorate();
        if (this.query) { this.applyFilter(true); }
    };
    MsPicker.prototype.decorateActive = function () {};

    MsPicker.prototype.decorate = function () {
        var o = this.o, items = this.ts.items;
        each(this.inner.querySelectorAll('.multiselect-option'), function (b) {
            var on = items.indexOf(b.getAttribute('data-value')) >= 0;
            var input = b.querySelector('input');
            b.classList.remove('selected');
            b.removeAttribute('role');
            b.removeAttribute('aria-selected');
            b.removeAttribute('data-selectable');
            if (input) { input.checked = on; input.disabled = b.classList.contains('disabled'); }
            if (o.selectedClass) { b.classList.toggle(o.selectedClass, on); }
        });
        this.updateSelectAll();
    };

    // multiselect's filter: items that do not match are hidden in place
    MsPicker.prototype.applyFilter = function () {
        var o = this.o, q = this.filter ? this.filter.value : '';
        this.query = q;
        var ci = o.enableCaseInsensitiveFiltering;
        if (ci) { q = q.toLowerCase(); }
        each(this.inner.querySelectorAll('.multiselect-option'), function (b) {
            var input = b.querySelector('input'), value = input ? input.value : '', text = b.querySelector('.form-check-label').textContent;
            var cand = o.filterBehavior === 'value' ? value : (o.filterBehavior === 'both' ? text + '\n' + value : text);
            if (ci) { cand = cand.toLowerCase(); }
            var show = !q;
            if (q) {
                if (o.enableFullValueFiltering && o.filterBehavior !== 'both') { show = q.indexOf(cand.trim().substring(0, q.length)) > -1; }
                else { show = cand.indexOf(q) > -1; }
            }
            b.style.display = show ? 'block' : 'none';
            b.classList.toggle('multiselect-filter-hidden', !show);
        });
        this.updateSelectAll();
        this.position();
    };

    MsPicker.prototype.visibleItems = function () {
        return Array.prototype.filter.call(this.inner.querySelectorAll('.multiselect-option'), function (b) {
            return !b.classList.contains('multiselect-filter-hidden') && !b.classList.contains('disabled');
        });
    };

    MsPicker.prototype.updateSelectAll = function () {
        if (!this.selectAllEl) { return; }
        var boxes = this.visibleItems().map(function (b) { return b.querySelector('input'); }).filter(function (i) { return i && !i.disabled; });
        var checked = boxes.filter(function (i) { return i.checked; }).length;
        var input = this.selectAllEl.querySelector('input');
        var on = checked > 0 && checked === boxes.length;
        input.checked = on;
        this.selectAllEl.classList.toggle(this.o.selectedClass, on);
    };

    MsPicker.prototype.toggleOption = function (b) {
        var o = this.o, el = this.select, v = b.getAttribute('data-value');
        var op = null;
        each(el.options, function (x) { if (!op && x.value === v) { op = x; } });
        if (!op) { return; }
        var checked;
        if (this.multiple) { checked = !op.selected; op.selected = checked; }
        else {
            if (op.selected) { return false; }
            each(el.options, function (x) { x.selected = false; });
            op.selected = true;
            checked = true;
        }
        this.syncItems();
        this.decorate();
        if (typeof o.onChange === 'function') { o.onChange.call(this, $(op), checked); }
        this.$select.change();
        this.updateButtonText();
        return true;
    };

    MsPicker.prototype.toggleAll = function () {
        var o = this.o, el = this.select, self = this;
        var items = this.visibleItems();
        var allOn = items.length > 0 && items.every(function (b) { return self.ts.items.indexOf(b.getAttribute('data-value')) >= 0; });
        var values = items.map(function (b) { return b.getAttribute('data-value'); });
        each(el.options, function (x) { if (values.indexOf(x.value) >= 0 && !x.disabled) { x.selected = !allOn; } });
        this.syncItems();
        this.decorate();
        if (!allOn) { o.onSelectAll.call(this); } else { o.onDeselectAll.call(this); }
        this.$select.change();
        this.updateButtonText();
        return true;
    };

    // the button's text and title, as multiselect's buttonText / buttonTitle wrote them
    MsPicker.prototype.updateButtonText = function () {
        var o = this.o, el = this.select;
        var selected = $(el).find('option').filter(':selected');
        var bt = (typeof o.buttonText === 'function' ? o.buttonText : function (options, select) {
            if (this.disabledText.length > 0 && select.prop('disabled')) { return this.disabledText; }
            if (options.length === 0) { return this.nonSelectedText; }
            var n = $('option', select).length;
            if (this.allSelectedText && options.length === n && n !== 1 && this.multiple) { return this.selectAllNumber ? this.allSelectedText + ' (' + options.length + ')' : this.allSelectedText; }
            if (this.numberDisplayed != 0 && options.length > this.numberDisplayed) { return options.length + ' ' + this.nSelectedText; }
            return options.map(function () { return msLabel(this); }).get().join(this.delimiterText);
        });
        var btt = (typeof o.buttonTitle === 'function' ? o.buttonTitle : function (options) {
            if (options.length === 0) { return this.nonSelectedText; }
            return options.map(function () { return msLabel(this); }).get().join(this.delimiterText);
        });
        var ctx = $.extend({}, o, {multiple: this.multiple});
        this.text.textContent = bt.call(ctx, selected, this.$select);
        this.control.setAttribute('title', btt.call(ctx, selected, this.$select));
    };
    MsPicker.prototype.update = MsPicker.prototype.updateButtonText;

    MsPicker.prototype.position = function () { placeMenu(this.wrapper, this.control, this.menu, false); };

    // multiselect's synchronizeButtonAndPopupWidth(), as the menu opens
    MsPicker.prototype.synchronizeWidth = function () {
        var mode = this.o.widthSynchronizationMode;
        if (mode === 'never') { return; }
        var w = $(this.control).outerWidth() + 'px';
        if (mode === 'always') { this.menu.style.minWidth = w; this.menu.style.maxWidth = w; }
        else if (mode === 'ifPopupIsSmaller') { this.menu.style.minWidth = w; }
    };

    MsPicker.prototype.open = function () {
        if (this.select.disabled || this.ts.isOpen) { return; }
        this.synchronizeWidth();
        this.o.onDropdownShow.call(this);
        this.ts.refreshOptions(false);
        this.ts.open();
        this.control.focus();
        this.o.onDropdownShown.call(this);
    };
    MsPicker.prototype.close = function () {
        if (!this.ts.isOpen) { return; }
        this.o.onDropdownHide.call(this);
        this.ts.close();
        this.o.onDropdownHidden.call(this);
    };
    MsPicker.prototype.toggle = function () {
        if (this.select.disabled) { return; }
        if (this.ts.isOpen) { this.close(); this.control.focus(); } else { this.open(); }
    };
    MsPicker.prototype.choose = function () {};

    // keys: Bootstrap's dropdown (arrows move the focus among the items, Escape closes) and multiselect's container
    MsPicker.prototype.keydown = function (e) {
        var self = this, ts = this.ts, which = e.which || e.keyCode, target = e.target;
        var isInput = /input|textarea/i.test(target.tagName), inMenu = contains(this.menu, target), onControl = target === this.control;
        if (!inMenu && !onControl) { return false; }
        var shown = function (b) { return b.offsetParent !== null; };
        // multiselect's own handler on its container (the button and the menu)
        var items = Array.prototype.filter.call(this.menu.querySelectorAll('.multiselect-option:not(.disabled), .multiselect-group:not(.disabled), .multiselect-all'), shown);
        var index = items.indexOf(document.activeElement);
        var filterFocused = !!this.filter && document.activeElement === this.filter;
        if (which === KEY.TAB && ts.isOpen) {
            this.close();
        } else if (which === KEY.ENTER) {
            var current = index === -1 ? items[items.length - 1] : items[index];
            if (current) { setTimeout(function () { current.focus(); }, 1); }
        } else if (which === KEY.UP) {
            if (index === 0 && !filterFocused && this.filter) { setTimeout(function () { self.filter.focus(); }, 1); }
        } else if (which === KEY.DOWN) {
            if (filterFocused) { setTimeout(function () { self.filter.blur(); if (items[0]) { items[0].focus(); } }, 1); }
            else if (index === -1 && this.filter) { setTimeout(function () { self.filter.focus(); }, 1); }
        }
        // Enter on multiselect's <button> clicked it: the control toggles the menu (an item is a real <button>)
        if (which === KEY.ENTER && onControl) { e.preventDefault(); this.toggle(); return true; }
        // Bootstrap's dropdown handler
        if (isInput ? (which === KEY.SPACE || (which !== KEY.ESC && ((which !== KEY.DOWN && which !== KEY.UP) || inMenu)))
                    : [KEY.UP, KEY.DOWN, KEY.ESC, KEY.SPACE].indexOf(which) === -1) { return true; }
        if (this.select.disabled || this.control.classList.contains('disabled')) { return true; }
        var isActive = ts.isOpen;
        if (!isActive && which === KEY.ESC) { return true; }
        e.preventDefault();
        if (!isActive || which === KEY.ESC || which === KEY.SPACE) {
            if (which === KEY.ESC) { this.control.focus(); }
            // a click on the toggle toggled; one on the menu was stopped by multiselect
            if (onControl) { this.toggle(); }
            return true;
        }
        var list = Array.prototype.filter.call(this.menu.querySelectorAll('.dropdown-item:not(.disabled):not(:disabled)'), shown);
        if (!list.length) { return true; }
        var i = list.indexOf(target);
        if (which === KEY.UP && i > 0) { i--; }
        if (which === KEY.DOWN && i < list.length - 1) { i++; }
        if (i < 0) { i = 0; }
        list[i].focus();
        return true;
    };

    MsPicker.prototype.pull = function () {
        var ts = this.ts;
        ts.clearOptions(function () { return false; });
        ts.addOptions(this.optionData());
        this.syncItems();
        ts.refreshOptions(false);
        this.updateButtonText();
    };

    // multiselect's API, on the <select>
    MsPicker.prototype.dataprovider = function (data) {
        var el = this.select, groupCounter = 0;
        while (el.firstChild) { el.removeChild(el.firstChild); }
        var make = function (d) {
            var op = document.createElement('option');
            op.value = d.value;
            op.setAttribute('label', d.label || d.value);
            if (d.title) { op.setAttribute('title', d.title); }
            if (d['class']) { op.setAttribute('class', d['class']); }
            if (d.selected) { op.setAttribute('selected', 'selected'); }
            if (d.disabled) { op.setAttribute('disabled', 'disabled'); }
            $.each(d.attributes || {}, function (k, v) { op.setAttribute('data-' + k, v); });
            return op;
        };
        (data || []).forEach(function (d) {
            if (Array.isArray(d.children)) {
                groupCounter++;
                var g = document.createElement('optgroup');
                g.setAttribute('label', d.label || 'Group ' + groupCounter);
                if (d.disabled) { g.setAttribute('disabled', 'disabled'); }
                d.children.forEach(function (s) { g.appendChild(make(s)); });
                el.appendChild(g);
            } else {
                var op = make(d);
                op.textContent = d.label || d.value;
                el.appendChild(op);
            }
        });
        this.rebuild();
    };
    MsPicker.prototype.selectValues = function (values, triggerOnChange) {
        var self = this, el = this.select;
        values = Array.isArray(values) ? values : [values];
        values.forEach(function (v) {
            if (v === null || v === undefined) { return; }
            each(el.options, function (op) {
                if (op.value === String(v)) { op.selected = true; } else if (!self.multiple) { op.selected = false; }
            });
        });
        this.syncItems();
        this.decorate();
        this.updateButtonText();
        if (triggerOnChange && values.length === 1) { this.o.onChange.call(this, $(el).find('option').filter(function () { return this.value === String(values[0]); }), true); }
    };
    MsPicker.prototype.deselect = function (values, triggerOnChange) {
        var el = this.select;
        values = Array.isArray(values) ? values : [values];
        values.forEach(function (v) { each(el.options, function (op) { if (op.value === String(v)) { op.selected = false; } }); });
        this.syncItems();
        this.decorate();
        this.updateButtonText();
        if (triggerOnChange && values.length === 1) { this.o.onChange.call(this, $(el).find('option').filter(function () { return this.value === String(values[0]); }), false); }
    };
    MsPicker.prototype.refresh = function () { this.syncItems(); this.decorate(); this.updateButtonText(); };
    MsPicker.prototype.rebuild = function () { this.pull(); if (this.select.disabled) { this.disable(); } };
    // multiselect disabled its <button>: no focus at all (the control loses its tabindex); Tom Select's own disable is
    // not used - it moves the focus away
    MsPicker.prototype.disable = function () {
        this.select.disabled = true;
        if (this.ts.isOpen) { this.close(); }
        this.control.classList.add('disabled');
        this.control.setAttribute('aria-disabled', 'true');
        this.control.removeAttribute('tabindex');
        this.updateButtonText();
    };
    MsPicker.prototype.enable = function () {
        this.select.disabled = false;
        this.control.classList.remove('disabled');
        this.control.removeAttribute('aria-disabled');
        this.control.setAttribute('tabindex', String(this.ts.tabIndex));
        this.updateButtonText();
    };
    MsPicker.prototype.selectAll = function () {
        each(this.select.options, function (op) { if (!op.disabled) { op.selected = true; } });
        this.syncItems(); this.decorate(); this.updateButtonText();
    };
    MsPicker.prototype.deselectAll = function () {
        each(this.select.options, function (op) { op.selected = false; });
        this.syncItems(); this.decorate(); this.updateButtonText();
    };
    MsPicker.prototype.destroy = function () {
        var el = this.select;
        this.native.parentNode.insertBefore(el, this.native);
        teardown(this.ts);
        document.removeEventListener('click', this.onDocClick);
        document.removeEventListener('keyup', this.onDocClick);
        if (this.native.parentNode) { this.native.parentNode.removeChild(this.native); }
        this.$select.removeData('multiselect');
    };
    MsPicker.prototype.setOptions = function (opts) { $.extend(this.o, opts || {}); this.updateButtonText(); };

    var MS_METHODS = {select: 'selectValues'};
    $.fn.multiselect = function (option) {
        var args = Array.prototype.slice.call(arguments, 1), ret;
        var chain = this.each(function () {
            if (this.tagName !== 'SELECT') { return; }
            var $this = $(this), inst = $this.data('multiselect');
            if (!inst) {
                inst = new MsPicker(this, $.extend({}, MS_DEFAULTS, $.fn.multiselect.defaults || {}, typeof option === 'object' ? option : {}));
            }
            if (typeof option === 'string') {
                var m = MS_METHODS[option] || option;
                if (typeof inst[m] === 'function') {
                    var r = inst[m].apply(inst, args);
                    if (r !== undefined) { ret = r; }
                }
            }
        });
        return ret !== undefined ? ret : chain;
    };
    $.fn.multiselect.Constructor = MsPicker;

    window.IrisPickers = {BsPicker: BsPicker, MsPicker: MsPicker, AjaxSearch: AjaxSearch, getSelectValues: getSelectValues};
})(window.jQuery);
