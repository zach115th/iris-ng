$('#search_value').keypress(function(event){
    var keycode = (event.keyCode ? event.keyCode : event.which);
    if(keycode == '13'){
        jQuery(this).blur();
        jQuery('#submit_search').focus().click();
        event.stopPropagation();
        return false;
    }
});


function buildCaseAnchor(data, row) {
    let a = $('<a>');
    a.attr('href', 'case?cid=' + row['case_id']);
    a.attr('target', '_blank');
    a.text(data || '');
    return a[0].outerHTML;
}


Table_1 = $("#file_search_table_1").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "ioc_name",
       "render": function (data, type, row, meta) {
            if (type === 'display') {
                let span_anchor = $('<span>');
                span_anchor.text(data);
                return span_anchor.html();
            }
            return data;
          }
       },
      { "data": "ioc_description",
        "render": function (data, type, row, meta) {
            if (type === 'display') {
                return ret_obj_dt_description(data);
            }
            return data;
          }
      },
      { "data": "type_name",
        "render": function (data, type, row, meta) {
            if (type === 'display') { data = sanitizeHTML(data);}
            return data;
          }},
      { "data": "case_name",
         "render": function (data, type, row, meta) {
            if (type === 'display') {
                return buildCaseAnchor(data, row);
            }
            return data;
          }},
      { "data": "customer_name",
         "render": function (data, type, row, meta) {
            if (type === 'display') { data = sanitizeHTML(data);}
            return data;
          } },
      { "data": "tlp_name",
        "render": function(data, type, row, meta) {
            if (type === 'display') {
                /* iris-ng 2.44.1: an IOC with no TLP is in the results now (the search joined the TLP inner) */
                if (!data) { return '<span class="text-muted">-</span>'; }
                data = sanitizeHTML(data);
                data = '<span class="badge text-bg-'+ iris_escape(row['tlp_bscolor']) +' ms-2">tlp:' + data + '</span>';
            }
            return data;
        }
      }
    ],
    filter: true,
    info: true,
    ordering: true,
    processing: true,
    retrieve: true,
    buttons: [
    { "extend": 'csvHtml5', "text":'Export',"className": 'btn btn-primary btn-border btn-round btn-sm float-start me-4 mt-2' },
    { "extend": 'copyHtml5', "text":'Copy',"className": 'btn btn-primary btn-border btn-round btn-sm float-start me-4 mt-2' },
    ]
});
$("#file_search_table_1").css("font-size", "12px");

Table_comments = $("#comments_search_table").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "comment_id",
       "render": function (data, type, row, meta) {
            if (type === 'display') {
                /* iris-ng (backlog #25 F1): a "Seen on MISP" popover used to be built here from row['ioc_misp'] and
                   row['misp_link'], unescaped into an HTML popover. A comment row never carries either field (the
                   /search comments query selects neither), so the branch never ran; it is gone rather than kept. */
                data = sanitizeHTML(data);
            }
            return data;
          }
       },
      { "data": "comment_text",
        "render": function (data, type, row, meta) {
            if (type === 'display') {
               return ret_obj_dt_description(data);
            }
            return data;
          }
      },
      { "data": "case_name",
         "render": function (data, type, row, meta) {
            return buildCaseAnchor(data, row);
          }},
      { "data": "customer_name",
         "render": function (data, type, row, meta) {
            if (type === 'display') { data = sanitizeHTML(data);}
            return data;
          }
      }
    ],
    filter: true,
    info: true,
    ordering: true,
    processing: true,
    retrieve: true,
    buttons: [
    { "extend": 'csvHtml5', "text":'Export',"className": 'btn btn-primary btn-border btn-round btn-sm float-start me-4 mt-2' },
    { "extend": 'copyHtml5', "text":'Copy',"className": 'btn btn-primary btn-border btn-round btn-sm float-start me-4 mt-2' },
    ]
});
$("#comments_search_table").css("font-size", "12px");


const stdButtons = [
    { "extend": 'csvHtml5', "text":'Export',"className": 'btn btn-primary btn-border btn-round btn-sm float-start me-4 mt-2' },
    { "extend": 'copyHtml5', "text":'Copy',"className": 'btn btn-primary btn-border btn-round btn-sm float-start me-4 mt-2' },
];

function safeDisplay(data) {
    if (data === null || data === undefined) return '';
    return sanitizeHTML(String(data));
}


Table_assets = $("#assets_search_table").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "asset_name",
        "render": function (data, type, row) {
            if (type === 'display') {
                let a = $('<a>');
                a.attr('href', 'case/assets?cid=' + row['case_id'] + '&shared=' + row['asset_id']);
                a.attr('target', '_blank');
                a.text(data || '');
                return a[0].outerHTML;
            }
            return data;
        }
      },
      { "data": "asset_description",
        "render": function (data, type) {
            if (type === 'display') return ret_obj_dt_description(data);
            return data;
        }
      },
      { "data": "asset_type",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "asset_ip",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "asset_domain",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "case_name",
        "render": function (data, type, row) {
            if (type === 'display') return buildCaseAnchor(data, row);
            return data;
        }
      },
      { "data": "customer_name",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      }
    ],
    filter: true, info: true, ordering: true, processing: true, retrieve: true,
    buttons: stdButtons
});
$("#assets_search_table").css("font-size", "12px");


Table_tasks = $("#tasks_search_table").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "task_title",
        "render": function (data, type, row) {
            if (type === 'display') {
                let a = $('<a>');
                a.attr('href', 'case/tasks?cid=' + row['case_id'] + '&shared=' + row['task_id']);
                a.attr('target', '_blank');
                a.text(data || '');
                return a[0].outerHTML;
            }
            return data;
        }
      },
      { "data": "task_description",
        "render": function (data, type) {
            if (type === 'display') return ret_obj_dt_description(data);
            return data;
        }
      },
      { "data": "status_name",
        "render": function (data, type, row) {
            if (type === 'display') {
                let color = row['status_bscolor'] || 'secondary';
                return '<span class="badge text-bg-' + iris_escape(color) + '">' + safeDisplay(data) + '</span>';
            }
            return data;
        }
      },
      { "data": "case_name",
        "render": function (data, type, row) {
            if (type === 'display') return buildCaseAnchor(data, row);
            return data;
        }
      },
      { "data": "customer_name",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      }
    ],
    filter: true, info: true, ordering: true, processing: true, retrieve: true,
    buttons: stdButtons
});
$("#tasks_search_table").css("font-size", "12px");


Table_evidence = $("#evidence_search_table").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "filename",
        "render": function (data, type, row) {
            if (type === 'display') {
                let a = $('<a>');
                a.attr('href', 'case/evidences?cid=' + row['case_id'] + '&shared=' + row['evidence_id']);
                a.attr('target', '_blank');
                a.text(data || '');
                return a[0].outerHTML;
            }
            return data;
        }
      },
      { "data": "file_description",
        "render": function (data, type) {
            if (type === 'display') return ret_obj_dt_description(data);
            return data;
        }
      },
      { "data": "type_name",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "file_hash",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "case_name",
        "render": function (data, type, row) {
            if (type === 'display') return buildCaseAnchor(data, row);
            return data;
        }
      },
      { "data": "customer_name",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      }
    ],
    filter: true, info: true, ordering: true, processing: true, retrieve: true,
    buttons: stdButtons
});
$("#evidence_search_table").css("font-size", "12px");


Table_events = $("#events_search_table").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "event_title",
        "render": function (data, type, row) {
            if (type === 'display') {
                let a = $('<a>');
                a.attr('href', 'case/timeline?cid=' + row['case_id'] + '&shared=' + row['event_id']);
                a.attr('target', '_blank');
                a.text(data || '');
                return a[0].outerHTML;
            }
            return data;
        }
      },
      { "data": "event_content",
        "render": function (data, type) {
            if (type === 'display') return ret_obj_dt_description(data);
            return data;
        }
      },
      { "data": "event_source",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "event_date",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "case_name",
        "render": function (data, type, row) {
            if (type === 'display') return buildCaseAnchor(data, row);
            return data;
        }
      },
      { "data": "customer_name",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      }
    ],
    filter: true, info: true, ordering: true, processing: true, retrieve: true,
    buttons: stdButtons
});
$("#events_search_table").css("font-size", "12px");


Table_cases = $("#cases_search_table").DataTable({
    dom: 'Bfrtip',
    aaData: [],
    aoColumns: [
      { "data": "case_name",
        "render": function (data, type, row) {
            if (type === 'display') return buildCaseAnchor(data, row);
            return data;
        }
      },
      { "data": "case_description",
        "render": function (data, type) {
            if (type === 'display') return ret_obj_dt_description(data);
            return data;
        }
      },
      { "data": "soc_id",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "open_date",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "close_date",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      },
      { "data": "customer_name",
        "render": function (data, type) {
            if (type === 'display') return safeDisplay(data);
            return data;
        }
      }
    ],
    filter: true, info: true, ordering: true, processing: true, retrieve: true,
    buttons: stdButtons
});
$("#cases_search_table").css("font-size", "12px");


/* iris-ng 2026-12-15: the cases a search is narrowed to - none picked = every case the search covers. The <select>
   is the source of truth (picker_compat.js); its options' values are case numbers. The list comes from
   GET /search/cases, the same cases POST /search covers; "Current case" is the case the page was opened in, drawn
   with the page (#search_current_case_data). */
var IrisSearchCases = (function () {
    var $sel = $('#search_cases');

    function caseNumber(v) {
        var n = parseInt(v, 10);
        return (n > 0 && String(n) === String(v).trim()) ? n : null;
    }

    function label(c) {
        return String(c.name || '') + ' (' + String(c.customer_name || '-') + ')' + (c.closed ? ' - closed' : '');
    }

    // the picker's options for an answer of GET /search/cases; undefined when the answer is an error
    function options(data) {
        if (api_request_failed(data)) { return; }
        var out = [];
        (Array.isArray(data.data) ? data.data : []).forEach(function (c) {
            var n = caseNumber(c && c.case_id);
            if (n !== null) { out.push({value: String(n), text: label(c)}); }
        });
        return out;
    }

    // the case the page was opened in, or null
    function current() {
        var el = document.getElementById('search_current_case_data');
        if (!el) { return null; }
        var c;
        try { c = JSON.parse(el.textContent || 'null'); } catch (e) { return null; }
        var n = c && caseNumber(c.case_id);
        return n ? {id: n, text: label(c)} : null;
    }

    function selectedOptions() {
        var seen = [], out = [];
        Array.prototype.forEach.call($sel[0] ? $sel[0].options : [], function (op) {
            var n = op.selected ? caseNumber(op.value) : null;
            if (n !== null && seen.indexOf(n) === -1) { seen.push(n); out.push({id: n, text: op.textContent}); }
        });
        return out;
    }

    // the body's case_ids: the picked case numbers, or null for every case
    function ids() {
        var out = selectedOptions().map(function (o) { return o.id; });
        return out.length ? out : null;
    }

    // the two shortcuts: "Current case" while it is not picked, "Search all cases" while anything is
    function sync() {
        var picked = ids() || [], cur = current();
        $('#search_cases_all').prop('hidden', !picked.length);
        $('#search_cases_current').prop('hidden', !cur || picked.indexOf(cur.id) !== -1);
    }

    function changed() {
        $sel.selectpicker('refresh');
        $sel.trigger('change');
    }

    function pick(id, text) {
        var op = Array.prototype.filter.call($sel[0].options, function (o) { return caseNumber(o.value) === id; })[0];
        if (!op) {
            op = new Option(text, String(id));
            $sel[0].appendChild(op);
        }
        op.selected = true;
        changed();
    }

    function clear() {
        Array.prototype.forEach.call($sel[0].options, function (o) { o.selected = false; });
        changed();
    }

    // the line above the results: what the last search covered
    function describe(sent) {
        var line = document.getElementById('search_scope_line');
        if (!line) { return; }
        if (!sent) {
            line.textContent = 'Searched every case.';
        } else {
            var names = selectedOptions().filter(function (o) { return sent.indexOf(o.id) !== -1; })
                .map(function (o) { return o.text; });
            line.textContent = 'Searched ' + (sent.length === 1 ? '1 case' : sent.length + ' cases') + ': '
                + (names.length === sent.length ? names.join('; ') : sent.map(function (n) { return '#' + n; }).join(', '));
        }
        line.hidden = false;
    }

    function init() {
        if (!$sel.length) { return; }
        $sel.selectpicker({liveSearch: true, title: 'All cases', selectedTextFormat: 'count > 2',
                           countSelectedText: function (n) { return n + ' cases'; }});
        $sel.on('change', sync);
        $('#search_cases_current').on('click', function (e) {
            e.preventDefault();
            var cur = current();
            if (cur) { pick(cur.id, cur.text); }
        });
        $('#search_cases_all').on('click', function (e) {
            e.preventDefault();
            clear();
        });
        sync();
        get_request_api('/search/cases')
        .done(function (data) {
            var first = options(data) || [];
            var have = (ids() || []);
            first.forEach(function (o) {
                if (have.indexOf(caseNumber(o.value)) === -1) { $sel[0].appendChild(new Option(o.text, o.value)); }
            });
            $sel.selectpicker('refresh');
            $sel.ajaxSelectPicker({
                ajax: {url: '/search/cases', type: 'GET', dataType: 'json'},
                minLength: 0,
                emptyRequest: true,
                clearOnEmpty: false,
                preserveSelected: true,
                locale: {searchPlaceholder: 'Case name, #number, SOC ID or customer', statusInitialized: '',
                         emptyTitle: 'All cases', statusNoResults: 'No case matches'},
                preprocessData: options
            });
        });
    }

    return {init: init, ids: ids, describe: describe, pick: pick, clear: clear, current: current};
})();


$('#submit_search').click(function () {
    search();
});


function search() {
    var data_sent = $('form#form_search').serializeObject();
    data_sent['csrf_token'] = $('#csrf_token').val();
    var case_ids = IrisSearchCases.ids();
    if (case_ids) { data_sent['case_ids'] = case_ids; }
    post_request_api('/search', JSON.stringify(data_sent), true, function (data) {
            $('#submit_search').text("Searching...");
    })
    .done((data) => {
        if (api_request_failed(data)) {
            return;
        }

        IrisSearchCases.describe(case_ids);
        $('#notes_msearch_list').empty();
        Table_1.clear();
        Table_comments.clear();
        Table_assets.clear();
        Table_tasks.clear();
        Table_evidence.clear();
        Table_events.clear();
        Table_cases.clear();
        $('#search_table_wrapper_1').hide();
        $('#search_table_wrapper_2').hide();
        $('#search_table_wrapper_3').hide();
        $('#search_table_wrapper_assets').hide();
        $('#search_table_wrapper_tasks').hide();
        $('#search_table_wrapper_evidence').hide();
        $('#search_table_wrapper_events').hide();
        $('#search_table_wrapper_cases').hide();
        val = $("input[type='radio']:checked").val();
        if (val == "ioc") {
            Table_1.rows.add(data.data);
            Table_1.columns.adjust().draw();
            $('#search_table_wrapper_1').show();

            $('#search_table_wrapper_1').on('click', function(e){
                if($('.popover').length>1)
                    $('.popover').popover('hide');
                    $(e.target).popover('toggle');
            });
        } else if (val == "notes") {
            for (e in data.data) {
                let li_anchor = $('<i>');
                li_anchor.addClass('list-group-item');
                let span_anchor = $('<span>');
                span_anchor.addClass('name');
                span_anchor.attr('style', 'cursor:pointer');
                span_anchor.attr('title', 'Click to open note');
                span_anchor.attr('onclick', 'note_in_details(' + data.data[e]['note_id'] + ', ' + data.data[e]['case_id'] + ');');
                span_anchor.text(data.data[e]['note_title'] + ' - ' + data.data[e]['case_name'] + ' - ' + data.data[e]['client_name']);
                li_anchor.append(span_anchor);
                $('#notes_msearch_list').append(li_anchor);

            }
            $('#search_table_wrapper_2').show();
        } else if (val == "comments") {
            Table_comments.rows.add(data.data);
            Table_comments.columns.adjust().draw();
            $('#search_table_wrapper_3').show();

            $('#search_table_wrapper_3').on('click', function(e){
                if($('.popover').length>1)
                    $('.popover').popover('hide');
                    $(e.target).popover('toggle');
            });
        } else if (val == "assets") {
            Table_assets.rows.add(data.data);
            Table_assets.columns.adjust().draw();
            $('#search_table_wrapper_assets').show();
        } else if (val == "tasks") {
            Table_tasks.rows.add(data.data);
            Table_tasks.columns.adjust().draw();
            $('#search_table_wrapper_tasks').show();
        } else if (val == "evidence") {
            Table_evidence.rows.add(data.data);
            Table_evidence.columns.adjust().draw();
            $('#search_table_wrapper_evidence').show();
        } else if (val == "events") {
            Table_events.rows.add(data.data);
            Table_events.columns.adjust().draw();
            $('#search_table_wrapper_events').show();
        } else if (val == "cases") {
            Table_cases.rows.add(data.data);
            Table_cases.columns.adjust().draw();
            $('#search_table_wrapper_cases').show();
        }
    })
    .always(() => {
        $('#submit_search').text("Search");
    });
}

function note_in_details(note_id, case_id) {
    window.open("/case/notes?cid=" + case_id + "&shared=" + note_id);

}

/* iris-ng 2026-12-15: the top bar's Search box opens this page with a text, a kind and "current case only"
   (#search_preset_data, drawn by the page route): fill the form and run the search once. The kind is taken from the
   page's own list, never from the preset's text. */
function iris_search_preset() {
    var el = document.getElementById('search_preset_data');
    if (!el) { return null; }
    var p;
    try { p = JSON.parse(el.textContent || 'null'); } catch (e) { return null; }
    if (!p || typeof p.q !== 'string' || !p.q) { return null; }
    var kinds = ['ioc', 'notes', 'comments', 'assets', 'tasks', 'evidence', 'events', 'cases'];
    var at = kinds.indexOf(p.kind);
    return {q: p.q, kind: at === -1 ? null : kinds[at], current_case: p.current_case === true};
}

$(document).ready(function(){
    IrisSearchCases.init();
    var preset = iris_search_preset();
    if (preset) {
        $('#search_value').val(preset.q);
        if (preset.kind) {
            $("input[name='search_type']").each(function () { this.checked = (this.value === preset.kind); });
        }
        var cur = preset.current_case ? IrisSearchCases.current() : null;
        if (cur) { IrisSearchCases.pick(cur.id, cur.text); }
        search();
    }
    $('#search_value').focus();
});
